begin;
-- Freeze supported writes until the bootstrap and trigger are both visible.
lock table public.operation_logs, public.measurements, public.log_revisions, public.applied_operations
  in share row exclusive mode;

create table xie_sync.change_heads (
  organization_id uuid primary key references public.organizations(id),
  position bigint not null check (position > 0)
);

create table xie_sync.log_changes (
  organization_id uuid not null references public.organizations(id),
  position bigint not null check (position > 0),
  entity_id uuid not null,
  version integer not null check (version > 0),
  operation_id uuid unique references public.applied_operations(operation_id),
  revision_id uuid,
  kind text not null check (kind in ('bootstrap','create','update')),
  applied_at timestamptz not null,
  snapshot jsonb not null,
  revisions jsonb not null,
  primary key (organization_id, position),
  foreign key (organization_id, entity_id) references public.operation_logs(organization_id, id),
  foreign key (organization_id, revision_id) references public.log_revisions(organization_id, id)
);
revoke all on xie_sync.change_heads, xie_sync.log_changes from public, anon, authenticated, service_role;

create function xie_sync.journal_revision(revision public.log_revisions)
returns jsonb language sql stable
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
  select jsonb_build_object('id', revision.id, 'version', revision.version,
    'changedAt', revision.changed_at, 'changedBy', revision.changed_by,
    'reason', revision.reason, 'snapshot', revision.snapshot)
$$;
revoke all on function xie_sync.journal_revision(public.log_revisions) from public, anon, authenticated, service_role;

insert into xie_sync.log_changes (
  organization_id, position, entity_id, version, revision_id, kind, applied_at, snapshot, revisions
)
select l.organization_id, row_number() over (partition by l.organization_id order by l.id),
  l.id, l.version, (select r.id from public.log_revisions r where
    (r.organization_id, r.log_id, r.version) = (l.organization_id, l.id, l.version)),
  'bootstrap', l.updated_at, xie_sync.snapshot(l.organization_id,l.id),
  coalesce((select jsonb_agg(xie_sync.journal_revision(r) order by r.version)
    from public.log_revisions r where (r.organization_id,r.log_id) = (l.organization_id,l.id)
      and r.version <= l.version and jsonb_typeof(r.snapshot->'measurements') = 'array'
      and r.snapshot->'log'->>'id' = l.id::text), '[]'::jsonb)
from public.operation_logs l;
insert into xie_sync.change_heads select organization_id, max(position)
  from xie_sync.log_changes group by organization_id;

create function xie_sync.publish_operation()
returns trigger language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  next_position bigint;
  revision public.log_revisions;
begin
  select * into strict revision from public.log_revisions r
    where (r.organization_id,r.log_id,r.version) = (new.organization_id,new.entity_id,new.target_version);
  -- The counter row stays locked through transaction commit. A later position
  -- cannot become visible before a lower position in this organization.
  insert into xie_sync.change_heads as head (organization_id, position) values (new.organization_id,1)
    on conflict (organization_id) do update set position = head.position + 1
    returning position into next_position;
  insert into xie_sync.log_changes (
    organization_id, position, entity_id, version, operation_id, revision_id, kind, applied_at, snapshot, revisions
  ) values (
    new.organization_id, next_position, new.entity_id, new.target_version, new.operation_id, revision.id,
    new.operation_type, new.applied_at, revision.snapshot, jsonb_build_array(xie_sync.journal_revision(revision))
  );
  return new;
end
$$;
revoke all on function xie_sync.publish_operation() from public, anon, authenticated, service_role;
create trigger publish_operation after insert on public.applied_operations
  for each row execute function xie_sync.publish_operation();

create function public.pull_operation_log_changes(organization uuid, cursor_position text default '0', page_size integer default 8)
returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $$
declare
  actor uuid := auth.uid();
  after_position bigint;
  head_position bigint;
  entries jsonb;
  last_position bigint;
  more boolean;
begin
  if actor is null then return '{"status":"forbidden"}'; end if;
  perform 1 from public.organization_members m
    where (m.organization_id,m.user_id) = (organization,actor) and m.active and m.role = 'gestor'
    for share;
  if not found then return '{"status":"forbidden"}'; end if;
  if cursor_position is null or cursor_position !~ '^(0|[1-9][0-9]{0,18})$' or
    cursor_position::numeric > 9223372036854775807 or page_size is null or page_size not between 1 and 32 then
    return '{"status":"validation_error","code":"invalid_page"}';
  end if;
  after_position := cursor_position::bigint;
  select coalesce((select h.position from xie_sync.change_heads h where organization_id=organization),0)
    into head_position;
  if after_position > head_position then
    return '{"status":"validation_error","code":"invalid_cursor"}';
  end if;

  -- Use the same observed high-water mark for the page and its hasMore bit.
  with page as (
    select * from xie_sync.log_changes c
      where c.organization_id=organization and c.position>after_position and c.position<=head_position
      order by c.position limit page_size
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'position', p.position::text, 'entityId',p.entity_id,'version',p.version,'kind',p.kind,
      'operationId',p.operation_id,'revisionId',p.revision_id,'appliedAt',p.applied_at,
      'snapshot',p.snapshot,'revisions',p.revisions
    ) order by p.position), '[]'::jsonb), coalesce(max(p.position),after_position)
    into entries,last_position from page p;
  more := last_position < head_position;
  return jsonb_build_object('status','ok','organizationId',organization,
    'nextCursor',last_position::text,'hasMore',more,'changes',entries);
exception when data_exception then
  return '{"status":"validation_error","code":"invalid_page"}';
end
$$;
revoke all on function public.pull_operation_log_changes(uuid,text,integer) from public, anon, authenticated, service_role;
grant execute on function public.pull_operation_log_changes(uuid,text,integer) to authenticated;
commit;
