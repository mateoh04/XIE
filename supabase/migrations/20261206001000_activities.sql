create schema xie_calendar;
create role xie_calendar_writer nologin noinherit nobypassrls;
grant xie_calendar_writer to postgres;
revoke all on schema xie_calendar from public, anon, authenticated, service_role;
grant usage on schema xie_calendar, xie_docs, xie_sync, public to xie_calendar_writer;
grant execute on function xie_sync.actor() to xie_calendar_writer;
grant select on public.organization_members, public.aqueducts, public.plants to xie_calendar_writer;
grant select (organization_id,id) on xie_docs.documents to xie_calendar_writer;
grant update (active) on public.organization_members to xie_calendar_writer;
create policy calendar_member_read on public.organization_members for select to xie_calendar_writer
  using (user_id = (select xie_sync.actor()));
create policy calendar_member_lock on public.organization_members for update to xie_calendar_writer
  using (user_id = (select xie_sync.actor())) with check (false);
create policy calendar_aqueduct_read on public.aqueducts for select to xie_calendar_writer using (true);
create policy calendar_plant_read on public.plants for select to xie_calendar_writer using (true);
create policy calendar_document_read on xie_docs.documents for select to xie_calendar_writer using (true);

create table xie_calendar.activities (
  organization_id uuid not null references public.organizations(id),
  id uuid not null,
  metadata jsonb not null,
  primary key (organization_id, id)
);
create table xie_calendar.revisions (
  organization_id uuid not null,
  id uuid not null,
  version int not null,
  request_id uuid not null,
  actor_id uuid not null,
  changed_at timestamptz not null,
  fingerprint bytea not null,
  snapshot jsonb not null,
  primary key (organization_id, id, version),
  unique (organization_id, request_id),
  foreign key (organization_id, id) references xie_calendar.activities(organization_id, id)
);
alter table xie_calendar.activities enable row level security;
alter table xie_calendar.revisions enable row level security;
revoke all on all tables in schema xie_calendar from public, anon, authenticated, service_role;
grant select, insert on xie_calendar.activities, xie_calendar.revisions to xie_calendar_writer;
grant update (metadata) on xie_calendar.activities to xie_calendar_writer;
create policy calendar_read on xie_calendar.activities for select to xie_calendar_writer using (true);
create policy calendar_insert on xie_calendar.activities for insert to xie_calendar_writer with check (true);
create policy calendar_update on xie_calendar.activities for update to xie_calendar_writer using (true) with check (true);
create policy calendar_revision_read on xie_calendar.revisions for select to xie_calendar_writer using (true);
create policy calendar_revision_insert on xie_calendar.revisions for insert to xie_calendar_writer
  with check (actor_id = (select xie_sync.actor()));

create function public.manage_organization_activity(organization uuid, action text, request jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp set timezone = 'UTC'
as $$
declare
  invalid constant jsonb := '{"status":"invalid"}';
  actor uuid := xie_sync.actor();
  activity_id uuid;
  operation_id uuid;
  aqueduct uuid;
  plant uuid;
  linked_doc uuid;
  existing jsonb;
  entry jsonb;
  fields jsonb;
  digest bytea;
  receipt xie_calendar.revisions%rowtype;
  changed timestamptz;
  completed timestamptz;
  expected int;
begin
  if actor is null or organization is null then return '{"status":"forbidden"}'; end if;
  perform 1 from public.organization_members m
    where m.organization_id = organization and m.user_id = actor and m.active and m.role = 'gestor' for share;
  if not found then return '{"status":"forbidden"}'; end if;
  if action = 'list' then
    return jsonb_build_object('status','listed','activities',(select coalesce(jsonb_agg(a.metadata
      order by a.metadata->>'dueDate', a.id),'[]'::jsonb) from xie_calendar.activities a where a.organization_id = organization));
  end if;
  if action is distinct from 'save' or jsonb_typeof(request) is distinct from 'object' or
    octet_length(request::text) > 8192 or not (request ?& array['id','requestId','expectedVersion','fields']) or
    request - array['id','requestId','expectedVersion','fields'] <> '{}'::jsonb or
    jsonb_typeof(request->'id') is distinct from 'string' or jsonb_typeof(request->'requestId') is distinct from 'string' or
    jsonb_typeof(request->'expectedVersion') is distinct from 'number' or
    (request->>'expectedVersion') !~ '^(0|[1-9][0-9]{0,9})$' then return invalid; end if;
  activity_id := (request->>'id')::uuid;
  operation_id := (request->>'requestId')::uuid;
  expected := (request->>'expectedVersion')::int;
  if expected = 0 and operation_id <> activity_id then return invalid; end if;
  fields := request->'fields';
  if jsonb_typeof(fields) is distinct from 'object' or not (fields ?& array[
      'title','description','category','aqueductId','plantId','dueDate','responsible','documentId','state']) or
     fields - array['title','description','category','aqueductId','plantId','dueDate','responsible','documentId','state'] <> '{}'::jsonb or
     jsonb_typeof(fields->'title') <> 'string' or (fields->>'title') !~ '[^[:space:]]' or length(fields->>'title') > 160 or
     jsonb_typeof(fields->'description') <> 'string' or length(fields->>'description') > 800 or
     jsonb_typeof(fields->'responsible') <> 'string' or length(fields->>'responsible') > 120 or
     jsonb_typeof(fields->'category') <> 'string' or (fields->>'category') not in
       ('control','ambiental','calidad','distrital','interna','informes') or
     jsonb_typeof(fields->'state') <> 'string' or (fields->>'state') not in ('pending','completed','archived') or
     jsonb_typeof(fields->'dueDate') <> 'string' or (fields->>'dueDate') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or
     (fields->>'dueDate')::date::text <> fields->>'dueDate' or exists (
       select 1 from unnest(array['aqueductId','plantId','documentId']) k where jsonb_typeof(fields->k) not in ('null','string'))
    then return invalid; end if;
  aqueduct := (fields->>'aqueductId')::uuid;
  plant := (fields->>'plantId')::uuid;
  linked_doc := (fields->>'documentId')::uuid;
  if (aqueduct is not null and not exists (select 1 from public.aqueducts a
      where (a.organization_id,a.id) = (organization,aqueduct))) or
     (plant is not null and (aqueduct is null or not exists (select 1 from public.plants p
      where (p.organization_id,p.aqueduct_id,p.id) = (organization,aqueduct,plant)))) or
     (linked_doc is not null and not exists (select 1 from xie_docs.documents d
      where (d.organization_id,d.id) = (organization,linked_doc))) then return invalid; end if;
  fields := fields || jsonb_build_object('aqueductId',aqueduct,'plantId',plant,'documentId',linked_doc);
  perform pg_advisory_xact_lock(90311,hashtext(organization::text));
  digest := sha256(convert_to(jsonb_build_array(actor,activity_id,expected,fields)::text,'UTF8'));
  select * into receipt from xie_calendar.revisions r where (r.organization_id,r.request_id) = (organization,operation_id);
  if found then
    if receipt.fingerprint <> digest then return '{"status":"id_reused"}'; end if;
    return jsonb_build_object('status','saved','requestId',operation_id,'activity',receipt.snapshot);
  end if;
  select a.metadata into existing from xie_calendar.activities a where (a.organization_id,a.id) = (organization,activity_id);
  if expected <> coalesce((existing->>'version')::int,0) then return '{"status":"conflict"}'; end if;
  changed := clock_timestamp();
  if existing is null then
    if fields->>'state' <> 'pending' then return invalid; end if;
    if (select count(*) from xie_calendar.activities a where a.organization_id = organization) >= 500 then
      return '{"status":"quota"}';
    end if;
    existing := jsonb_build_object('id',activity_id,'organizationId',organization,'createdBy',actor,'createdAt',changed);
  end if;
  if fields->>'state' = 'completed' then completed := coalesce((existing->>'completedAt')::timestamptz,changed); end if;
  if fields->>'state' = 'archived' then completed := (existing->>'completedAt')::timestamptz; end if;
  entry := existing || fields || jsonb_build_object('updatedAt',changed,'completedAt',completed,'version',expected + 1);
  if expected = 0 then
    insert into xie_calendar.activities values (organization,activity_id,entry);
  else
    update xie_calendar.activities a set metadata = entry where (a.organization_id,a.id) = (organization,activity_id);
  end if;
  insert into xie_calendar.revisions values (organization,activity_id,expected + 1,operation_id,actor,changed,digest,entry);
  return jsonb_build_object('status','saved','requestId',operation_id,'activity',entry);
exception when data_exception then return invalid;
end;
$$;
revoke all on function public.manage_organization_activity(uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.manage_organization_activity(uuid,text,jsonb) to authenticated;
grant create on schema public to xie_calendar_writer;
alter function public.manage_organization_activity(uuid,text,jsonb) owner to xie_calendar_writer;
revoke create on schema public from xie_calendar_writer;
