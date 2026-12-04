alter table public.organization_members
  add column role text not null default 'gestor' check (role in ('gestor')),
  add column active boolean not null default false;

-- Existing memberships were explicitly provisioned under the initial schema.
update public.organization_members set active = true;

alter policy organization_member_read on public.organizations
  using (id in (
    select organization_id from public.organization_members
    where user_id = (select auth.uid()) and active and role = 'gestor'
  ));

do $policies$
declare table_name text;
begin
  foreach table_name in array array['aqueducts', 'plants', 'plant_parameters', 'operation_logs', 'measurements', 'log_revisions']
  loop
    execute format(
      'alter policy tenant_read on public.%I using
        (organization_id in (select organization_id from public.organization_members
          where user_id = (select auth.uid()) and active and role = ''gestor''))',
      table_name
    );
  end loop;
end
$policies$;

alter table public.operation_logs add unique (organization_id, plant_id, id);
alter table public.plant_parameters add unique (organization_id, plant_id, id);
alter table public.measurements add column plant_id uuid;
update public.measurements m set plant_id = l.plant_id
  from public.operation_logs l where (m.organization_id, m.log_id) = (l.organization_id, l.id);
alter table public.measurements
  alter column plant_id set not null,
  add foreign key (organization_id, plant_id, log_id)
    references public.operation_logs (organization_id, plant_id, id),
  add foreign key (organization_id, plant_id, parameter_id)
    references public.plant_parameters (organization_id, plant_id, id);
create index measurements_parameter_scope_idx on public.measurements (organization_id, plant_id, parameter_id);
