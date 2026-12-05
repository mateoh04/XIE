begin;

-- Only the guarded PowerShell entry point is intended for hosted provisioning.
do $demo$
declare
  fixture_emails text[] := array['xie-frailejon-1@example.com', 'xie-frailejon-2@example.com', 'xie-arrayanes-1@example.com'];
  org_a uuid := 'd3e00000-0000-4000-8000-000000000001';
  org_b uuid := 'd3e00000-0000-4000-8000-000000000002';
  aqueduct_a uuid := 'd3e00000-0000-4000-8000-000000000011';
  aqueduct_b uuid := 'd3e00000-0000-4000-8000-000000000012';
  plant_a uuid := 'd3e00000-0000-4000-8000-000000000021';
  plant_b uuid := 'd3e00000-0000-4000-8000-000000000022';
begin
  if to_regprocedure('public.recover_operation_log_receipt(jsonb)') is null then
    raise exception 'Aplica primero las cinco migraciones de XIE.';
  end if;
  lock table public.organizations, public.organization_members in share row exclusive mode;
  if (select count(*) from auth.users where email = any(fixture_emails) and email_confirmed_at is not null) <> 3
    or exists (select 1 from auth.users where email is null or email <> all(fixture_emails))
    or exists (select 1 from public.organizations where id not in (org_a, org_b))
    or exists (
      select 1 from public.organization_members m join auth.users u on u.id = m.user_id
      where m.role <> 'gestor' or not m.active
        or m.organization_id <> case when u.email = fixture_emails[3] then org_b else org_a end
    ) then
    raise exception 'El destino no corresponde a la demo dedicada con sus tres cuentas confirmadas y membresías esperadas.';
  end if;

  insert into public.organizations (id, name) values
    (org_a, 'Acueducto comunitario El Frailejón — Demo'),
    (org_b, 'Acueducto comunitario Los Arrayanes — Demo')
    on conflict (id) do nothing;
  insert into public.organization_members (organization_id, user_id, role, active)
    select case when email = fixture_emails[3] then org_b else org_a end, id, 'gestor', true
    from auth.users where email = any(fixture_emails)
    on conflict do nothing;
  insert into public.aqueducts (id, organization_id, name, location) values
    (aqueduct_a, org_a, 'Acueducto El Frailejón — Demo', 'Ubicación ficticia'),
    (aqueduct_b, org_b, 'Acueducto Los Arrayanes — Demo', 'Ubicación ficticia')
    on conflict (id) do nothing;
  insert into public.plants (id, organization_id, aqueduct_id, name) values
    (plant_a, org_a, aqueduct_a, 'PTAP El Frailejón — Demo'),
    (plant_b, org_b, aqueduct_b, 'PTAP Los Arrayanes — Demo')
    on conflict (id) do nothing;
  insert into public.plant_parameters
    (organization_id, plant_id, code, label, unit, required, display_order, product_name) values
    (org_a, plant_a, 'flow', 'Caudal', 'L/s', true, 1, null),
    (org_a, plant_a, 'ph', 'pH', '', false, 2, null),
    (org_a, plant_a, 'turbidity', 'Turbiedad', 'UNT', false, 3, null),
    (org_a, plant_a, 'free_chlorine', 'Cloro residual libre', 'mg/L', false, 4, null),
    (org_a, plant_a, 'dosage', 'Dosificación', 'mg/L', false, 5, 'Producto ficticio'),
    (org_b, plant_b, 'flow', 'Caudal', 'L/s', true, 1, null)
    on conflict (organization_id, plant_id, code) do nothing;
end;
$demo$;

commit;
