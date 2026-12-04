begin;
insert into auth.users (id) values ('10000000-0000-4000-8000-000000000001');
insert into public.organizations (id,name) values ('10000000-0000-4000-8000-000000000002','Organización ficticia');
insert into public.organization_members (organization_id,user_id,active)
  values ('10000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001',true);
insert into public.aqueducts (id,organization_id,name)
  values ('10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000002','Acueducto ficticio');
insert into public.plants (id,organization_id,aqueduct_id,name)
  values ('10000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000003','PTAP ficticia');
insert into public.plant_parameters (id,organization_id,plant_id,code,label,unit,required)
  values ('10000000-0000-4000-8000-000000000005','10000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000004','flow','Caudal','L/s',true);

set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $check$
declare
  request jsonb := '{
    "protocolVersion":1,"operationId":"10000000-0000-4000-8000-000000000006",
    "organizationId":"10000000-0000-4000-8000-000000000002","aqueductId":"10000000-0000-4000-8000-000000000003",
    "plantId":"10000000-0000-4000-8000-000000000004","entityId":"10000000-0000-4000-8000-000000000007",
    "operationType":"create","baseVersion":0,"targetVersion":1,
    "record":{"recordedAt":"2026-01-01T08:00:00-05:00","responsibleName":"Operador ficticio","notes":"","maintenanceDescription":""},
    "measurements":[{"id":"10000000-0000-4000-8000-000000000008","parameterId":"10000000-0000-4000-8000-000000000005",
      "parameterCode":"flow","parameterLabel":"Caudal","unit":"L/s","parameterVersion":1,"value":0}],
    "revisionId":"10000000-0000-4000-8000-000000000009","reason":"Creación ficticia","clientChangedAt":"2026-01-02T13:00:00Z"
  }';
  ack jsonb;
begin
  if has_function_privilege('anon','public.apply_operation_log(jsonb)','EXECUTE') or
    has_function_privilege('service_role','public.apply_operation_log(jsonb)','EXECUTE')
    then raise exception 'RPC execution grants escaped the ordinary authenticated boundary'; end if;
  ack := public.apply_operation_log(request);
  if ack->>'status' is distinct from 'applied' then raise exception 'RPC create: %', ack; end if;
  if public.apply_operation_log(jsonb_set(request,'{measurements,0,value}','0.00')) is distinct from
    (ack || '{"status":"already_applied"}'::jsonb) then raise exception 'Canonical retry changed acknowledgement'; end if;
  if has_table_privilege(current_user,'public.applied_operations','SELECT,INSERT,UPDATE,DELETE')
    then raise exception 'Ordinary user can access receipts'; end if;
  if not exists(select 1 from public.log_revisions where log_id = (request->>'entityId')::uuid
    and changed_by = auth.uid() and snapshot#>'{measurements,0,value}' = '0'::jsonb)
    then raise exception 'Missing actor or persisted zero'; end if;
  perform set_config('xie.test_request',request::text,true);
end
$check$;
reset role;
update public.organization_members set active = false where user_id = '10000000-0000-4000-8000-000000000001';
set local role authenticated;
do $check$
begin
  if public.apply_operation_log(current_setting('xie.test_request')::jsonb) is distinct from '{"status":"forbidden"}'::jsonb
    then raise exception 'Revoked member can retrieve receipt'; end if;
end
$check$;
reset role;
rollback;
