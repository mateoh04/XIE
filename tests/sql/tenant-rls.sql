begin;

insert into auth.users (id) values
  ('aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-0000-4000-8000-000000000001');

-- Repeat the full hierarchy in two tenants without persistent test data.
do $fixture$
declare
  suffix text;
  tenant uuid;
  member_id uuid;
  aqueduct uuid;
  plant uuid;
  parameter uuid;
  log uuid;
begin
  foreach suffix in array array['aaaaaaaa', 'bbbbbbbb'] loop
    member_id := (suffix || '-0000-4000-8000-000000000001')::uuid;
    insert into public.organizations (name) values (suffix) returning id into tenant;
    insert into public.organization_members values (tenant, member_id);
    insert into public.aqueducts (organization_id, name) values (tenant, 'Acueducto ficticio') returning id into aqueduct;
    insert into public.plants (organization_id, aqueduct_id, name) values (tenant, aqueduct, 'PTAP ficticia') returning id into plant;
    insert into public.plant_parameters (organization_id, plant_id, code, label, unit)
      values (tenant, plant, 'flow', 'Caudal', 'L/s') returning id into parameter;
    insert into public.operation_logs (id, organization_id, aqueduct_id, plant_id, recorded_at, responsible_name)
      values (gen_random_uuid(), tenant, aqueduct, plant, now(), 'Operador ficticio') returning id into log;
    insert into public.measurements (id, organization_id, log_id, parameter_id, parameter_code, parameter_label, parameter_version, value, unit)
      values (gen_random_uuid(), tenant, log, parameter, 'flow', 'Caudal', 1, 0, 'L/s');
    insert into public.log_revisions (id, organization_id, log_id, version, changed_by, reason, snapshot)
      values (gen_random_uuid(), tenant, log, 1, member_id, 'Creación ficticia', '{}');
  end loop;
end
$fixture$;

-- Each authenticated JWT subject can read exactly its own tenant, including descendant tables.
set local role authenticated;
do $assert_authenticated$
declare
  suffix text;
  expected_org uuid;
  table_name text;
  visible integer;
  foreign_rows integer;
begin
  foreach suffix in array array['aaaaaaaa', 'bbbbbbbb'] loop
    perform set_config('request.jwt.claim.sub', suffix || '-0000-4000-8000-000000000001', true);
    select id into strict expected_org from public.organizations where name = suffix;
    if (select count(*) from public.organizations) <> 1 then
      raise exception 'An authenticated member saw a second organization';
    end if;
    foreach table_name in array array['organization_members', 'aqueducts', 'plants', 'plant_parameters',
                                      'operation_logs', 'measurements', 'log_revisions'] loop
      execute format('select count(*), count(*) filter (where organization_id <> $1) from public.%I', table_name)
        into visible, foreign_rows using expected_org;
      if visible <> 1 or foreign_rows <> 0 then
        raise exception 'Invalid tenant visibility in % for %', table_name, suffix;
      end if;
      if has_table_privilege(current_user, 'public.' || table_name, 'INSERT, UPDATE, DELETE, TRUNCATE') then
        raise exception 'Unexpected mutation privilege on %', table_name;
      end if;
    end loop;
    begin
      insert into public.organization_members values (expected_org, auth.uid());
      raise exception 'Membership write was allowed';
    exception when insufficient_privilege then
      null;
    end;
  end loop;

  perform set_config('request.jwt.claim.sub', 'cccccccc-0000-4000-8000-000000000001', true);
  if exists (select 1 from public.organizations) or exists (select 1 from public.operation_logs) then
    raise exception 'User without membership can access tenant data';
  end if;

  if has_table_privilege(current_user, 'public.organizations', 'INSERT, UPDATE, DELETE, TRUNCATE') then
    raise exception 'Unexpected organization mutation privilege';
  end if;
end
$assert_authenticated$;

set local role anon;
do $assert_anonymous$
declare table_name text;
begin
  foreach table_name in array array['organizations', 'organization_members', 'aqueducts', 'plants',
                                  'plant_parameters', 'operation_logs', 'measurements', 'log_revisions'] loop
    if has_table_privilege(current_user, 'public.' || table_name, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') then
      raise exception 'Anonymous access granted on %', table_name;
    end if;
  end loop;
end
$assert_anonymous$;

reset role;
do $assert_hierarchy$
declare
  a uuid;
  b_aqueduct uuid;
  a_log uuid;
  b_tenant uuid;
begin
  select id into strict a from public.organizations where name = 'aaaaaaaa';
  select id into strict b_tenant from public.organizations where name = 'bbbbbbbb';
  select id into strict b_aqueduct from public.aqueducts where organization_id = b_tenant;
  select id into strict a_log from public.operation_logs where organization_id = a;
  begin
    insert into public.plants (organization_id, aqueduct_id, name) values (a, b_aqueduct, 'Cruce inválido');
    raise exception 'Cross-tenant plant was allowed';
  exception when foreign_key_violation then
    null;
  end;
  begin
    insert into public.log_revisions (id, organization_id, log_id, version, changed_by, reason, snapshot)
      values (gen_random_uuid(), b_tenant, a_log, 2, 'bbbbbbbb-0000-4000-8000-000000000001', 'Cruce inválido', '{}');
    raise exception 'Cross-tenant revision was allowed';
  exception when foreign_key_violation then
    null;
  end;
end
$assert_hierarchy$;

rollback;
