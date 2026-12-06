-- Application and retirement share one validator, canonical fingerprint and lock.
create table xie_sync.retired_operations (
  operation_id uuid primary key,
  organization_id uuid not null,
  actor_id uuid not null,
  request_fingerprint bytea not null check (octet_length(request_fingerprint) = 32),
  retired_at timestamptz not null
);
alter table xie_sync.retired_operations enable row level security;
revoke all on xie_sync.retired_operations from public, anon, authenticated, service_role;
grant select, insert on xie_sync.retired_operations to xie_sync_writer;
create policy retired_operation_read on xie_sync.retired_operations for select to xie_sync_writer using (true);
create policy retired_operation_insert on xie_sync.retired_operations for insert to xie_sync_writer
  with check (actor_id = (select xie_sync.actor()));

create function xie_sync.process_operation_log(request jsonb, retire boolean)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
set timezone = 'UTC'
as $apply$
declare
  actor uuid := xie_sync.actor();
  uuid_format constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  time_format constant text := '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$';
  denied constant jsonb := '{"status":"forbidden"}';
  invalid constant jsonb := '{"status":"validation_error","code":"invalid_request"}';
  header_keys constant text[] := array[
    'protocolVersion','operationId','organizationId','aqueductId','plantId','entityId','operationType',
    'baseVersion','targetVersion','record','measurements','revisionId','reason','clientChangedAt'
  ];
  record_keys constant text[] := array['recordedAt','responsibleName','notes','maintenanceDescription'];
  measure_keys constant text[] := array['id','parameterId','parameterCode','parameterLabel','parameterVersion','value','unit','productName','samplingPoint'];
  tenant uuid;
  aqueduct uuid;
  plant uuid;
  entity uuid;
  operation uuid;
  revision uuid;
  kind text;
  base integer;
  target integer;
  occurred timestamptz;
  declared_change timestamptz;
  applied_time timestamptz;
  entry jsonb;
  reading jsonb;
  requested_parameter uuid;
  seen_parameters uuid[] := '{}';
  seen_measurements uuid[] := '{}';
  normalized_measurements jsonb := '[]';
  canonical jsonb;
  digest bytea;
  receipt public.applied_operations%rowtype;
  retired xie_sync.retired_operations%rowtype;
  current_log public.operation_logs%rowtype;
  required_ids uuid[];
  previous public.measurements%rowtype;
  configuration public.plant_parameters%rowtype;
  acknowledgement jsonb;
begin
  if actor is null then return denied; end if;
  if jsonb_typeof(request) is distinct from 'object' or pg_column_size(request) > 262144
    or coalesce(request->>'organizationId', '') !~ uuid_format then return invalid; end if;
  tenant := (request->>'organizationId')::uuid;

  -- SHARE is incompatible with UPDATE/DELETE of this membership. A waiting writer rechecks active.
  perform 1 from public.organization_members m
    where m.organization_id = tenant and m.user_id = actor and m.active and m.role = 'gestor'
    for share;
  if not found then return denied; end if;

  if not (request ?& header_keys) or request - header_keys <> '{}'::jsonb
    or request->'protocolVersion' is distinct from '1'::jsonb
    or exists (select 1 from unnest(array['operationId','aqueductId','plantId','entityId','revisionId']) as k(key)
      where coalesce(request->>k.key, '') !~ uuid_format)
    or coalesce(request->>'operationType','') not in ('create','update')
    or jsonb_typeof(request->'baseVersion') is distinct from 'number'
    or jsonb_typeof(request->'targetVersion') is distinct from 'number'
    or coalesce(request->>'baseVersion','') !~ '^\d{1,10}$'
    or coalesce(request->>'targetVersion','') !~ '^\d{1,10}$'
    or jsonb_typeof(request->'reason') is distinct from 'string'
    or coalesce(request->>'reason','') !~ '[^[:space:]]'
    or char_length(btrim(request->>'reason')) not between 1 and 1000
    or coalesce(request->>'clientChangedAt','') !~ time_format
    then return invalid;
  end if;

  operation := (request->>'operationId')::uuid;
  aqueduct := (request->>'aqueductId')::uuid;
  plant := (request->>'plantId')::uuid;
  entity := (request->>'entityId')::uuid;
  revision := (request->>'revisionId')::uuid;
  kind := request->>'operationType';
  base := (request->>'baseVersion')::integer;
  target := (request->>'targetVersion')::integer;
  declared_change := (request->>'clientChangedAt')::timestamptz;
  if (kind = 'create' and base <> 0) or (kind = 'update' and base < 1)
      or target::bigint <> base::bigint + 1 then return invalid; end if;

  entry := request->'record';
  if jsonb_typeof(entry) is distinct from 'object' or not (entry ?& record_keys)
    or entry - record_keys <> '{}'::jsonb
    or coalesce(entry->>'recordedAt','') !~ time_format
    or exists (select 1 from unnest(record_keys) as k(key) where jsonb_typeof(entry->k.key) is distinct from 'string')
    or char_length(btrim(entry->>'responsibleName')) not between 1 and 200
    or coalesce(entry->>'responsibleName','') !~ '[^[:space:]]'
    or char_length(entry->>'notes') > 10000 or char_length(entry->>'maintenanceDescription') > 10000
    or jsonb_typeof(request->'measurements') is distinct from 'array'
    then return invalid;
  end if;
  occurred := (entry->>'recordedAt')::timestamptz;
  if jsonb_array_length(request->'measurements') > 256 then return invalid; end if;
  entry := entry || jsonb_build_object('recordedAt', occurred);

  for reading in select value from jsonb_array_elements(request->'measurements') loop
    if jsonb_typeof(reading) is distinct from 'object'
      or not (reading ?& (measure_keys[1:7])) or reading - measure_keys <> '{}'::jsonb
      or coalesce(reading->>'id','') !~ uuid_format or coalesce(reading->>'parameterId','') !~ uuid_format
      or jsonb_typeof(reading->'parameterCode') is distinct from 'string'
      or jsonb_typeof(reading->'parameterLabel') is distinct from 'string'
      or jsonb_typeof(reading->'unit') is distinct from 'string'
      or char_length(btrim(reading->>'parameterCode')) not between 1 and 100
      or char_length(btrim(reading->>'parameterLabel')) not between 1 and 300
      or char_length(reading->>'unit') > 100
      or jsonb_typeof(reading->'parameterVersion') is distinct from 'number'
      or coalesce(reading->>'parameterVersion','') !~ '^[1-9]\d{0,9}$'
      or (reading->>'parameterVersion')::bigint > 2147483647
      or jsonb_typeof(reading->'value') is distinct from 'number'
      or exists (select 1 from unnest(array['productName','samplingPoint']) as k(key)
        where coalesce(jsonb_typeof(reading->k.key), 'null') not in ('null', 'string')
          or coalesce(char_length(reading->>k.key), 0) > 300)
      or (reading->>'parameterCode' = 'dosage' and coalesce(reading->>'productName','') !~ '[^[:space:]]')
      then return invalid;
    end if;
    requested_parameter := (reading->>'parameterId')::uuid;
    if requested_parameter = any(seen_parameters) or (reading->>'id')::uuid = any(seen_measurements)
      then return invalid; end if;
    seen_parameters := array_append(seen_parameters, requested_parameter);
    seen_measurements := array_append(seen_measurements, (reading->>'id')::uuid);
    if not ((reading->>'value')::double precision > '-Infinity'::double precision and
            (reading->>'value')::double precision < 'Infinity'::double precision) then return invalid; end if;
    normalized_measurements := normalized_measurements || jsonb_build_array(reading || jsonb_build_object(
      'value', trim_scale((reading->>'value')::numeric), 'productName', reading->>'productName',
      'samplingPoint', reading->>'samplingPoint'
    ));
  end loop;

  select coalesce(jsonb_agg(value order by value->>'parameterId'), '[]'::jsonb)
    into normalized_measurements from jsonb_array_elements(normalized_measurements);
  canonical := request || jsonb_build_object('protocolVersion', 1, 'record', entry,
    'clientChangedAt', declared_change, 'measurements', normalized_measurements);
  digest := sha256(convert_to(canonical::text, 'UTF8'));

  -- Distinct lock namespaces and fixed ordering also serialize absent rows and concurrent duplicate UUIDs.
  perform pg_advisory_xact_lock(90301, hashtext(operation::text));
  select * into receipt from public.applied_operations r where r.operation_id = operation;
  if found then
    if receipt.actor_id <> actor or receipt.organization_id <> tenant then return denied; end if;
    if receipt.request_fingerprint <> digest then
      return '{"status":"validation_error","code":"operation_id_reused"}'::jsonb;
    end if;
    return receipt.acknowledgement || '{"status":"already_applied"}'::jsonb;
  end if;
  select * into retired from xie_sync.retired_operations r where r.operation_id = operation;
  if found then
    if (retired.actor_id, retired.organization_id) <> (actor, tenant) then return denied; end if;
    if retired.request_fingerprint <> digest then
      return '{"status":"validation_error","code":"operation_id_reused"}'::jsonb;
    end if;
    return jsonb_build_object('status','retired','operationId',operation,'entityId',entity,
      'revisionId',revision,'retiredAt',retired.retired_at);
  end if;

  perform pg_advisory_xact_lock(90302, hashtext(tenant::text || '/' || entity::text));
  if retire then
    if not exists (select 1 from public.plants p
        where (p.organization_id,p.aqueduct_id,p.id) = (tenant,aqueduct,plant))
        or exists (select 1 from public.operation_logs l where (l.organization_id,l.id) = (tenant,entity)
          and (l.aqueduct_id,l.plant_id) <> (aqueduct,plant)) then return denied;
    end if;
    applied_time := clock_timestamp();
    insert into xie_sync.retired_operations(operation_id,organization_id,actor_id,request_fingerprint,retired_at)
      values (operation,tenant,actor,digest,applied_time);
    return jsonb_build_object('status','retired','operationId',operation,'entityId',entity,
      'revisionId',revision,'retiredAt',applied_time);
  end if;
  select * into current_log from public.operation_logs l
    where (l.organization_id, l.id) = (tenant, entity) for update;
  if found then
    if (current_log.aqueduct_id, current_log.plant_id) <> (aqueduct, plant) then return invalid; end if;
    if current_log.version <> base then
      return jsonb_build_object('status','conflict','code','version_mismatch','operationId',operation,
        'entityId',entity,'serverVersion',current_log.version,'serverSnapshot',xie_sync.snapshot(tenant, entity));
    end if;
  elsif kind = 'update' then
    return jsonb_build_object('status','conflict','code','not_found','operationId',operation,
      'entityId',entity,'serverVersion',null,'serverSnapshot',null);
  end if;

  -- Lock catalog scope and existing parameter rows while validating authoritative configuration.
  perform 1 from public.plants p where (p.organization_id, p.aqueduct_id, p.id) = (tenant, aqueduct, plant) for update;
  if not found then return invalid; end if;
  perform 1 from public.plant_parameters p where (p.organization_id, p.plant_id) = (tenant, plant)
    order by p.id for share;
  if kind = 'create' then
    select coalesce(array_agg(p.id order by p.id), '{}'::uuid[]) into required_ids
    from public.plant_parameters p
    where (p.organization_id, p.plant_id) = (tenant, plant) and p.active and p.required;
  else
    -- NULL identifies a pre-migration record with no authoritative historical requirements.
    required_ids := coalesce(current_log.original_required_parameter_ids, '{}'::uuid[]);
  end if;
  if not (required_ids <@ seen_parameters) then
    return '{"status":"validation_error","code":"required_measurement_missing"}'::jsonb;
  end if;

  for reading in select value from jsonb_array_elements(normalized_measurements) loop
    requested_parameter := (reading->>'parameterId')::uuid;
    select * into configuration from public.plant_parameters p
      where (p.organization_id, p.plant_id, p.id) = (tenant, plant, requested_parameter);
    if not found then return '{"status":"validation_error","code":"parameter_outside_plant"}'::jsonb; end if;
    select * into previous from public.measurements m
      where (m.organization_id, m.log_id, m.parameter_id) = (tenant, entity, requested_parameter);

    if found and previous.parameter_version = (reading->>'parameterVersion')::integer then
      if (previous.parameter_code, previous.parameter_label, previous.unit)
        <> (reading->>'parameterCode', reading->>'parameterLabel', reading->>'unit') then
        return jsonb_build_object('status','configuration_conflict','code','snapshot_mismatch',
          'operationId',operation,'entityId',entity,'parameterId',requested_parameter);
      end if;
    elsif not configuration.active or configuration.version <> (reading->>'parameterVersion')::integer
        or (configuration.code, configuration.label, configuration.unit)
          <> (reading->>'parameterCode', reading->>'parameterLabel', reading->>'unit') then
      return jsonb_build_object('status','configuration_conflict','code','unverified_parameter_version',
        'operationId',operation,'entityId',entity,'parameterId',requested_parameter);
    end if;
  end loop;

  applied_time := clock_timestamp();
  if kind = 'create' then
    insert into public.operation_logs (id, organization_id, aqueduct_id, plant_id, recorded_at, responsible_name,
      notes, maintenance_description, created_at, updated_at, version, original_required_parameter_ids)
    values (entity, tenant, aqueduct, plant, occurred, entry->>'responsibleName', entry->>'notes',
      entry->>'maintenanceDescription', applied_time, applied_time, target, required_ids);
  else
    update public.operation_logs l set recorded_at = occurred, responsible_name = entry->>'responsibleName',
      notes = entry->>'notes', maintenance_description = entry->>'maintenanceDescription', updated_at = applied_time, version = target
      where (l.organization_id, l.id) = (tenant, entity);
  end if;

  delete from public.measurements m where (m.organization_id, m.log_id) = (tenant, entity);
  insert into public.measurements (id, organization_id, plant_id, log_id, parameter_id, parameter_code,
    parameter_label, parameter_version, value, unit, product_name, sampling_point)
  select (m->>'id')::uuid, tenant, plant, entity, (m->>'parameterId')::uuid, m->>'parameterCode',
    m->>'parameterLabel', (m->>'parameterVersion')::integer, (m->>'value')::double precision,
    m->>'unit', m->>'productName', m->>'samplingPoint'
  from jsonb_array_elements(normalized_measurements) as item(m);

  insert into public.log_revisions (id, organization_id, log_id, version, changed_at, changed_by, reason, snapshot)
    values (revision, tenant, entity, target, applied_time, actor, request->>'reason', xie_sync.snapshot(tenant, entity));
  acknowledgement := jsonb_build_object('status','applied','operationId',operation,'entityId',entity,
    'serverVersion',target,'revisionId',revision,'appliedAt',applied_time);
  insert into public.applied_operations (operation_id, organization_id, entity_id, actor_id, operation_type,
    base_version, target_version, request_fingerprint, applied_at, acknowledgement)
  values (operation, tenant, entity, actor, kind, base, target, digest, applied_time, acknowledgement);
  return acknowledgement;
exception
  when data_exception then return invalid;
  when integrity_constraint_violation then
    -- The exception block unwinds all writes and locks acquired by the RPC before returning.
    return '{"status":"validation_error","code":"aggregate_constraint"}'::jsonb;
end
$apply$;

revoke all on function xie_sync.process_operation_log(jsonb, boolean) from public, anon, authenticated, service_role;
grant create on schema xie_sync to xie_sync_writer;
alter function xie_sync.process_operation_log(jsonb, boolean) owner to xie_sync_writer;
revoke create on schema xie_sync from xie_sync_writer;

create or replace function public.apply_operation_log(request jsonb)
returns jsonb language sql security definer set search_path = ''
as $$ select xie_sync.process_operation_log(request, false) $$;

create function public.resolve_or_retire_operation_log(request jsonb)
returns jsonb language sql security definer set search_path = ''
as $$ select xie_sync.process_operation_log(request, true) $$;
revoke all on function public.resolve_or_retire_operation_log(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.resolve_or_retire_operation_log(jsonb) to authenticated;
grant create on schema public to xie_sync_writer;
alter function public.resolve_or_retire_operation_log(jsonb) owner to xie_sync_writer;
revoke create on schema public from xie_sync_writer;

-- The frontend uses this endpoint to distinguish a backend with fencing support.
create function public.read_manageable_plant_configuration(organization uuid, plant uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select public.read_plant_parameter_config(organization, plant) $$;
revoke all on function public.read_manageable_plant_configuration(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.read_manageable_plant_configuration(uuid, uuid) to authenticated;
