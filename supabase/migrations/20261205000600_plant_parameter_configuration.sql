alter table public.organization_members add column can_manage_parameters boolean not null default false;
alter table public.plants add column parameter_config_version integer not null default 1 check (parameter_config_version > 0);

create table xie_sync.parameter_config_requests (
  request_id uuid primary key,
  organization_id uuid not null,
  plant_id uuid not null,
  actor_id uuid not null,
  fingerprint bytea not null,
  previous_version integer not null,
  resulting_version integer not null,
  changed_at timestamptz not null,
  reason text not null,
  before_config jsonb,
  after_config jsonb,
  foreign key (organization_id, plant_id) references public.plants (organization_id, id),
  check ((resulting_version = previous_version and before_config is null and after_config is null) or
         (resulting_version::bigint = previous_version::bigint + 1 and before_config is not null and after_config is not null))
);
create unique index parameter_config_revision_version on xie_sync.parameter_config_requests
  (organization_id, plant_id, resulting_version) where before_config is not null;
alter table xie_sync.parameter_config_requests enable row level security;
revoke all on xie_sync.parameter_config_requests from public, anon, authenticated, service_role;

create role xie_parameter_writer nologin noinherit nobypassrls;
grant xie_parameter_writer to postgres;
grant usage on schema xie_sync, public to xie_parameter_writer;
grant execute on function xie_sync.actor() to xie_parameter_writer;
grant select on public.organization_members, public.plants, public.plant_parameters to xie_parameter_writer;
-- PostgreSQL requires UPDATE privileges for row locks. RLS prohibits membership writes.
grant update (can_manage_parameters) on public.organization_members to xie_parameter_writer;
grant update (parameter_config_version) on public.plants to xie_parameter_writer;
grant insert on public.plant_parameters to xie_parameter_writer;
grant update (label, unit, required, active, display_order, product_name, version)
  on public.plant_parameters to xie_parameter_writer;
grant select, insert on xie_sync.parameter_config_requests to xie_parameter_writer;

create policy parameter_member_read on public.organization_members for select to xie_parameter_writer
  using (user_id = (select xie_sync.actor()));
create policy parameter_member_lock on public.organization_members for update to xie_parameter_writer
  using (user_id = (select xie_sync.actor())) with check (false);
create policy parameter_plant_read on public.plants for select to xie_parameter_writer using (true);
create policy parameter_plant_update on public.plants for update to xie_parameter_writer using (true) with check (true);
create policy parameter_catalog_read on public.plant_parameters for select to xie_parameter_writer using (true);
create policy parameter_catalog_insert on public.plant_parameters for insert to xie_parameter_writer with check (true);
create policy parameter_catalog_update on public.plant_parameters for update to xie_parameter_writer using (true) with check (true);
create policy parameter_receipt_read on xie_sync.parameter_config_requests for select to xie_parameter_writer using (true);
create policy parameter_receipt_insert on xie_sync.parameter_config_requests for insert to xie_parameter_writer
  with check (actor_id = (select xie_sync.actor()));

create function xie_sync.parameter_snapshot(tenant uuid, plant uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'code', p.code, 'label', p.label, 'unit', p.unit, 'required', p.required,
    'active', p.active, 'displayOrder', p.display_order, 'productName', p.product_name, 'version', p.version
  ) order by p.display_order, p.id), '[]'::jsonb)
  from public.plant_parameters p where (p.organization_id, p.plant_id) = (tenant, plant);
$$;
revoke all on function xie_sync.parameter_snapshot(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function xie_sync.parameter_snapshot(uuid, uuid) to xie_parameter_writer;

create function public.read_plant_parameter_config(organization uuid, plant uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object('status', 'ok', 'organizationId', p.organization_id, 'plantId', p.id,
      'version', p.parameter_config_version, 'canManage', m.can_manage_parameters,
      'parameters', xie_sync.parameter_snapshot(p.organization_id, p.id))
    from public.plants p join public.organization_members m on m.organization_id = p.organization_id
    where (p.organization_id, p.id) = (organization, plant)
      and m.user_id = xie_sync.actor() and m.active and m.role = 'gestor'
  ), '{"status":"forbidden"}'::jsonb);
$$;

create function public.read_plant_parameter_revisions(organization uuid, plant uuid, after_version integer default 1)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case
    when not exists (
      select 1 from public.plants p join public.organization_members m on m.organization_id = p.organization_id
      where (p.organization_id, p.id) = (organization, plant)
        and m.user_id = xie_sync.actor() and m.active and m.role = 'gestor'
    ) then '{"status":"forbidden"}'::jsonb
    when after_version is null or after_version < 1 then '{"status":"validation_error","code":"invalid_request"}'::jsonb
    else jsonb_build_object('status', 'ok', 'revisions', coalesce((
      select jsonb_agg(jsonb_build_object('organizationId', r.organization_id, 'plantId', r.plant_id,
        'requestId', r.request_id, 'actorId', r.actor_id, 'changedAt', r.changed_at, 'reason', r.reason,
        'previousVersion', r.previous_version, 'version', r.resulting_version,
        'before', r.before_config, 'after', r.after_config) order by r.resulting_version)
      from (select q.* from xie_sync.parameter_config_requests q
        where (q.organization_id, q.plant_id) = (organization, plant)
          and q.before_config is not null and q.resulting_version > after_version
        order by q.resulting_version limit 10) r
    ), '[]'::jsonb)) end;
$$;

create function public.apply_plant_parameter_config(request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  invalid constant jsonb := '{"status":"validation_error","code":"invalid_request"}';
  denied constant jsonb := '{"status":"forbidden"}';
  uuid_pattern constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  headers constant text[] := array['protocolVersion','requestId','organizationId','plantId','expectedVersion','changes','reason'];
  fields constant text[] := array['action','id','code','label','unit','required','active','displayOrder','productName'];
  actor uuid := xie_sync.actor();
  tenant uuid;
  plant uuid;
  request_uuid uuid;
  expected integer;
  current_version integer;
  previous_version integer;
  reason text;
  item jsonb;
  normalized jsonb := '[]';
  digest bytea;
  old_row public.plant_parameters%rowtype;
  prior xie_sync.parameter_config_requests%rowtype;
  parameter uuid;
  before_config jsonb;
  after_config jsonb;
  stamp timestamptz;
begin
  if actor is null then return denied; end if;
  if jsonb_typeof(request) is distinct from 'object' then return invalid; end if;
  if octet_length(request::text) > 65536 or
      not (request ?& headers) or request - headers <> '{}' or request->'protocolVersion' <> '1'::jsonb or
      jsonb_typeof(request->'expectedVersion') <> 'number' or jsonb_typeof(request->'reason') <> 'string' or
      jsonb_typeof(request->'changes') <> 'array' then return invalid; end if;
  if exists (select 1 from unnest(array['requestId','organizationId','plantId']) as f(key)
       where coalesce(request->>key, '') !~ uuid_pattern) then return invalid; end if;
  reason := btrim(request->>'reason', E' \t\r\n');
  if length(reason) not between 1 and 1000 or jsonb_array_length(request->'changes') not between 1 and 50 or
      (request->>'expectedVersion')::numeric not between 1 and 2147483647 or
      (request->>'expectedVersion')::numeric <> trunc((request->>'expectedVersion')::numeric) then return invalid; end if;
  tenant := (request->>'organizationId')::uuid;
  plant := (request->>'plantId')::uuid;
  request_uuid := (request->>'requestId')::uuid;
  expected := (request->>'expectedVersion')::numeric::integer;

  perform 1 from public.organization_members m where m.organization_id = tenant and m.user_id = actor
    and m.active and m.role = 'gestor' and m.can_manage_parameters for share;
  if not found then return denied; end if;

  for item in select value from jsonb_array_elements(request->'changes') loop
    if jsonb_typeof(item) is distinct from 'object' then return invalid; end if;
    if not (item ?& fields) or item - fields <> '{}' or
       coalesce(item->>'action','') not in ('create','update') or coalesce(item->>'id','') !~ uuid_pattern or
       jsonb_typeof(item->'code') <> 'string' or coalesce(item->>'code','') !~ '^[a-z][a-z0-9_]{0,99}$' or
       jsonb_typeof(item->'label') <> 'string' or jsonb_typeof(item->'unit') <> 'string' or
       jsonb_typeof(item->'required') <> 'boolean' or jsonb_typeof(item->'active') <> 'boolean' or
       jsonb_typeof(item->'displayOrder') <> 'number' or jsonb_typeof(item->'productName') not in ('string','null')
       then return invalid; end if;
    item := item || jsonb_build_object('label', btrim(item->>'label', E' \t\r\n'),
      'unit', btrim(item->>'unit', E' \t\r\n'),
      'productName', nullif(btrim(item->>'productName', E' \t\r\n'), ''));
    if length(item->>'label') not between 1 and 300 or length(item->>'unit') > 100 or
        length(item->>'productName') > 300 or (item->>'displayOrder')::numeric not between 0 and 9999 or
        (item->>'displayOrder')::numeric <> trunc((item->>'displayOrder')::numeric) then return invalid; end if;
    normalized := normalized || jsonb_build_array(item || jsonb_build_object('displayOrder', (item->>'displayOrder')::numeric::integer));
  end loop;
  if (select count(distinct value->>'id') from jsonb_array_elements(normalized)) <> jsonb_array_length(normalized) or
      (select count(distinct value->>'code') from jsonb_array_elements(normalized)) <> jsonb_array_length(normalized) then return invalid; end if;
  select jsonb_agg(value order by value->>'id') into normalized from jsonb_array_elements(normalized);
  digest := sha256(convert_to((request || jsonb_build_object('protocolVersion', 1, 'expectedVersion', expected,
    'reason', reason, 'changes', normalized))::text, 'UTF8'));

  perform pg_advisory_xact_lock(90303, hashtext(request_uuid::text));
  select p.parameter_config_version into current_version from public.plants p
    where (p.organization_id, p.id) = (tenant, plant) for update;
  if not found then return denied; end if;
  select q.* into prior from xie_sync.parameter_config_requests q where q.request_id = request_uuid;
  if found then
    if (prior.organization_id, prior.plant_id, prior.actor_id) <> (tenant, plant, actor) then return denied; end if;
    if prior.fingerprint <> digest then return '{"status":"validation_error","code":"request_id_reused"}'::jsonb; end if;
    return jsonb_build_object('status','already_applied','requestId',request_uuid,'version',prior.resulting_version,
      'changed', prior.before_config is not null);
  end if;
  if current_version <> expected then return jsonb_build_object('status','conflict','version',current_version); end if;
  if (select count(*) from public.plant_parameters p where (p.organization_id, p.plant_id) = (tenant, plant))
      + (select count(*) from jsonb_array_elements(normalized) where value->>'action' = 'create') > 256
    then return invalid; end if;
  for item in select value from jsonb_array_elements(normalized) loop
    parameter := (item->>'id')::uuid;
    if item->>'action' = 'create' then
      if exists (select 1 from public.plant_parameters p where (p.organization_id, p.plant_id, p.code) = (tenant, plant, item->>'code'))
        then return invalid; end if;
    elsif not exists (select 1 from public.plant_parameters p
        where (p.organization_id, p.plant_id, p.id, p.code) = (tenant, plant, parameter, item->>'code')) then
      return invalid;
    end if;
  end loop;

  before_config := xie_sync.parameter_snapshot(tenant, plant);
  previous_version := current_version;
  for item in select value from jsonb_array_elements(normalized) loop
    parameter := (item->>'id')::uuid;
    if item->>'action' = 'create' then
      insert into public.plant_parameters (id, organization_id, plant_id, code, label, unit, required, active, display_order, product_name, version)
      values (parameter, tenant, plant, item->>'code', item->>'label', item->>'unit', (item->>'required')::boolean,
        (item->>'active')::boolean, (item->>'displayOrder')::integer, item->>'productName', 1);
    else
      select p.* into old_row from public.plant_parameters p where (p.organization_id, p.plant_id, p.id) = (tenant, plant, parameter);
      if (old_row.label, old_row.unit, old_row.required, old_row.active, old_row.display_order, old_row.product_name)
         is distinct from (item->>'label', item->>'unit', (item->>'required')::boolean, (item->>'active')::boolean,
           (item->>'displayOrder')::integer, item->>'productName') then
        update public.plant_parameters p set label = item->>'label', unit = item->>'unit',
          required = (item->>'required')::boolean, active = (item->>'active')::boolean,
          display_order = (item->>'displayOrder')::integer, product_name = item->>'productName',
          version = p.version + case when (old_row.label, old_row.unit, old_row.product_name)
            is distinct from (item->>'label', item->>'unit', item->>'productName') then 1 else 0 end
        where (p.organization_id, p.plant_id, p.id) = (tenant, plant, parameter);
      end if;
    end if;
  end loop;
  after_config := xie_sync.parameter_snapshot(tenant, plant);
  if before_config <> after_config then
    update public.plants p set parameter_config_version = previous_version + 1
      where (p.organization_id, p.id) = (tenant, plant) returning p.parameter_config_version into current_version;
  else
    before_config := null;
    after_config := null;
  end if;
  stamp := clock_timestamp();
  insert into xie_sync.parameter_config_requests
    values (request_uuid, tenant, plant, actor, digest, previous_version, current_version, stamp, reason, before_config, after_config);
  return jsonb_build_object('status','applied','requestId',request_uuid,'version',current_version,'changed',before_config is not null);
exception when integrity_constraint_violation or numeric_value_out_of_range or invalid_text_representation then
  return invalid;
end;
$$;

revoke all on function public.apply_plant_parameter_config(jsonb),
  public.read_plant_parameter_config(uuid, uuid), public.read_plant_parameter_revisions(uuid, uuid, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.apply_plant_parameter_config(jsonb),
  public.read_plant_parameter_config(uuid, uuid), public.read_plant_parameter_revisions(uuid, uuid, integer) to authenticated;
grant create on schema public to xie_parameter_writer;
alter function public.apply_plant_parameter_config(jsonb) owner to xie_parameter_writer;
alter function public.read_plant_parameter_config(uuid, uuid) owner to xie_parameter_writer;
alter function public.read_plant_parameter_revisions(uuid, uuid, integer) owner to xie_parameter_writer;
revoke create on schema public from xie_parameter_writer;
