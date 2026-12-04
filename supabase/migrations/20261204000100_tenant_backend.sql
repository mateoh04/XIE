create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> '')
);

create table public.organization_members (
  organization_id uuid not null references public.organizations(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (organization_id, user_id)
);
create index organization_members_user_idx on public.organization_members (user_id);

create table public.aqueducts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  name text not null check (btrim(name) <> ''),
  location text not null default '',
  unique (organization_id, id)
);

create table public.plants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  aqueduct_id uuid not null,
  name text not null check (btrim(name) <> ''),
  foreign key (organization_id, aqueduct_id) references public.aqueducts(organization_id, id),
  unique (organization_id, id),
  unique (organization_id, aqueduct_id, id)
);

create table public.plant_parameters (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  plant_id uuid not null,
  code text not null check (btrim(code) <> ''),
  label text not null check (btrim(label) <> ''),
  unit text not null,
  required boolean not null default false,
  active boolean not null default true,
  display_order integer not null default 0,
  version integer not null default 1 check (version >= 1),
  product_name text,
  foreign key (organization_id, plant_id) references public.plants(organization_id, id),
  unique (organization_id, plant_id, code)
);

create table public.operation_logs (
  id uuid primary key,
  organization_id uuid not null,
  aqueduct_id uuid not null,
  plant_id uuid not null,
  recorded_at timestamptz not null,
  responsible_name text not null check (btrim(responsible_name) <> ''),
  notes text not null default '',
  maintenance_description text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1 check (version >= 1),
  foreign key (organization_id, aqueduct_id, plant_id) references public.plants(organization_id, aqueduct_id, id),
  unique (organization_id, id)
);
create index operation_logs_plant_date_idx on public.operation_logs (organization_id, plant_id, recorded_at desc);

create table public.measurements (
  id uuid primary key,
  organization_id uuid not null,
  log_id uuid not null,
  parameter_id uuid not null,
  parameter_code text not null,
  parameter_label text not null,
  parameter_version integer not null check (parameter_version >= 1),
  value double precision not null check (value > '-Infinity'::double precision and value < 'Infinity'::double precision),
  unit text not null,
  product_name text,
  sampling_point text,
  foreign key (organization_id, log_id) references public.operation_logs(organization_id, id),
  unique (organization_id, log_id, parameter_id),
  check (parameter_code <> 'dosage' or coalesce(btrim(product_name), '') <> '')
);

create table public.log_revisions (
  id uuid primary key,
  organization_id uuid not null,
  log_id uuid not null,
  version integer not null check (version >= 1),
  changed_at timestamptz not null default now(),
  changed_by uuid not null references auth.users(id),
  reason text not null check (btrim(reason) <> ''),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  foreign key (organization_id, log_id) references public.operation_logs(organization_id, id),
  unique (organization_id, log_id, version)
);

-- Membership is provisioned by a trusted administrator. Users can only read their own membership rows.
alter table public.organization_members enable row level security;
revoke all on public.organization_members from public, anon, authenticated;
grant select on public.organization_members to authenticated;
create policy own_memberships on public.organization_members for select to authenticated
  using (user_id = (select auth.uid()));

alter table public.organizations enable row level security;
revoke all on public.organizations from public, anon, authenticated;
grant select on public.organizations to authenticated;
create policy organization_member_read on public.organizations for select to authenticated
  using (id in (select organization_id from public.organization_members where user_id = (select auth.uid())));

-- Exposed business tables are read-only until the aggregate write protocol is implemented.
do $policies$
declare table_name text;
begin
  foreach table_name in array array['aqueducts', 'plants', 'plant_parameters', 'operation_logs', 'measurements', 'log_revisions']
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant select on public.%I to authenticated', table_name);
    execute format(
      'create policy tenant_read on public.%I for select to authenticated using
        (organization_id in (select organization_id from public.organization_members where user_id = (select auth.uid())))',
      table_name
    );
  end loop;
end
$policies$;
