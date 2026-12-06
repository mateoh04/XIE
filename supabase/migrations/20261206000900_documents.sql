create schema xie_docs;
create role xie_document_writer nologin noinherit nobypassrls;
grant xie_document_writer to postgres;
revoke all on schema xie_docs from public, anon, authenticated, service_role;
grant usage on schema xie_docs, xie_sync, public to xie_document_writer;
grant execute on function xie_sync.actor() to xie_document_writer;
grant select on public.organization_members, public.aqueducts, public.plants to xie_document_writer;
grant update (active) on public.organization_members to xie_document_writer;
create policy docs_membership_read on public.organization_members for select to xie_document_writer
  using (user_id = (select xie_sync.actor()));
create policy docs_membership_lock on public.organization_members for update to xie_document_writer
  using (user_id = (select xie_sync.actor())) with check (false);
create policy docs_aqueduct_read on public.aqueducts for select to xie_document_writer using (true);
create policy docs_plant_read on public.plants for select to xie_document_writer using (true);

create table xie_docs.documents (
  organization_id uuid not null references public.organizations(id),
  id uuid not null,
  metadata jsonb not null,
  bytes integer not null check (bytes between 1 and 2097152),
  creation_fingerprint bytea not null,
  primary key (organization_id, id)
);
create table xie_docs.contents (
  organization_id uuid not null,
  id uuid not null,
  contents bytea not null check (octet_length(contents) between 1 and 2097152),
  primary key (organization_id, id),
  foreign key (organization_id,id) references xie_docs.documents(organization_id,id)
);
create table xie_docs.revisions (
  organization_id uuid not null,
  id uuid not null,
  version integer not null,
  actor_id uuid not null,
  changed_at timestamptz not null,
  snapshot jsonb not null,
  primary key (organization_id,id,version),
  foreign key (organization_id,id) references xie_docs.documents(organization_id,id)
);
alter table xie_docs.documents enable row level security;
alter table xie_docs.contents enable row level security;
alter table xie_docs.revisions enable row level security;
revoke all on all tables in schema xie_docs from public, anon, authenticated, service_role;
grant select, insert on xie_docs.documents, xie_docs.contents to xie_document_writer;
grant update (metadata) on xie_docs.documents to xie_document_writer;
grant insert on xie_docs.revisions to xie_document_writer;
create policy docs_metadata_read on xie_docs.documents for select to xie_document_writer using (true);
create policy docs_metadata_insert on xie_docs.documents for insert to xie_document_writer with check (true);
create policy docs_metadata_update on xie_docs.documents for update to xie_document_writer using (true) with check (true);
create policy docs_content_read on xie_docs.contents for select to xie_document_writer using (true);
create policy docs_content_insert on xie_docs.contents for insert to xie_document_writer with check (true);
create policy docs_revision_insert on xie_docs.revisions for insert to xie_document_writer with check (actor_id = (select xie_sync.actor()));

create function public.manage_organization_document(organization uuid, action text, request jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp set timezone = 'UTC'
as $$
declare
  invalid constant jsonb := '{"status":"invalid"}';
  denied constant jsonb := '{"status":"forbidden"}';
  actor uuid := xie_sync.actor();
  document_id uuid;
  aqueduct uuid;
  plant uuid;
  saved xie_docs.documents%rowtype;
  entry_metadata jsonb;
  fields jsonb;
  file_bytes bytea;
  digest bytea;
  fingerprint bytea;
  filename text;
  mime text;
  changed timestamptz;
  next_version integer;
begin
  if actor is null or organization is null then return denied; end if;
  perform 1 from public.organization_members m
    where m.organization_id = organization and m.user_id = actor and m.active and m.role = 'gestor' for share;
  if not found then return denied; end if;
  if jsonb_typeof(request) is distinct from 'object' or action is null then return invalid; end if;
  if action = 'list' then
    return jsonb_build_object('status','listed','documents',(select coalesce(jsonb_agg(d.metadata
      order by (d.metadata->>'updatedAt')::timestamptz desc, d.id),'[]'::jsonb)
      from xie_docs.documents d where d.organization_id = organization));
  end if;
  if jsonb_typeof(request->'id') is distinct from 'string' then return invalid; end if;
  document_id := (request->>'id')::uuid;
  if action = 'download' then
    select c.contents into file_bytes from xie_docs.contents c where (c.organization_id,c.id) = (organization,document_id);
    if not found then return '{"status":"not_found"}'; end if;
    return jsonb_build_object('status','downloaded','id',document_id,'content',replace(encode(file_bytes,'base64'), E'\n',''));
  end if;
  if action not in ('create','update') or
     (action = 'create' and octet_length(request->>'content') > 2796204) or
     (action = 'update' and request ? 'content') then return invalid; end if;
  fields := request->'fields';
  if jsonb_typeof(fields) is distinct from 'object' or not (fields ?& array[
      'title','description','category','aqueductId','plantId','documentDate','expiresOn','archived']) or
     fields - array['title','description','category','aqueductId','plantId','documentDate','expiresOn','archived'] <> '{}'::jsonb or
     jsonb_typeof(fields->'title') <> 'string' or (fields->>'title') !~ '[^[:space:]]' or length(fields->>'title') > 200 or
     jsonb_typeof(fields->'description') <> 'string' or length(fields->>'description') > 2000 or
     jsonb_typeof(fields->'category') <> 'string' or (fields->>'category') not in
       ('control','ambiental','calidad','distrital','interna','informes') or
     jsonb_typeof(fields->'archived') <> 'boolean' or exists (
       select 1 from unnest(array['aqueductId','plantId','documentDate','expiresOn']) k
       where jsonb_typeof(fields->k) not in ('null','string')) then return invalid; end if;
  if exists (select 1 from unnest(array['documentDate','expiresOn']) k
    where fields->>k is not null and ((fields->>k) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or (fields->>k)::date::text <> fields->>k)) then return invalid; end if;
  aqueduct := (fields->>'aqueductId')::uuid;
  plant := (fields->>'plantId')::uuid;
  if (aqueduct is not null and not exists (select 1 from public.aqueducts a
      where (a.organization_id,a.id) = (organization,aqueduct))) or
     (plant is not null and (aqueduct is null or not exists (select 1 from public.plants p
      where (p.organization_id,p.aqueduct_id,p.id) = (organization,aqueduct,plant)))) then return invalid; end if;
  fields := fields || jsonb_build_object('aqueductId',aqueduct,'plantId',plant);
  -- All creations for an organization share one lock, including idempotent replays.
  if action = 'create' then perform pg_advisory_xact_lock(90310,hashtext(organization::text)); end if;
  select * into saved from xie_docs.documents d where (d.organization_id,d.id) = (organization,document_id) for update;
  changed := clock_timestamp();
  if action = 'update' then
    if saved.id is null then return '{"status":"not_found"}'; end if;
    if request - array['id','fields','expectedVersion'] <> '{}'::jsonb or
       jsonb_typeof(request->'expectedVersion') is distinct from 'number' or
       (request->>'expectedVersion') !~ '^[1-9][0-9]{0,9}$' then return invalid; end if;
    next_version := (saved.metadata->>'version')::integer;
    if (request->>'expectedVersion')::bigint <> next_version then return '{"status":"conflict"}'; end if;
    next_version := next_version + 1;
    entry_metadata := saved.metadata || fields || jsonb_build_object('updatedAt',changed,'version',next_version);
    update xie_docs.documents d set metadata = entry_metadata
      where (d.organization_id,d.id) = (organization,document_id);
  else
    if request - array['id','fields','name','mime','content'] <> '{}'::jsonb or
       jsonb_typeof(request->'content') is distinct from 'string' or
       jsonb_typeof(request->'name') is distinct from 'string' or jsonb_typeof(request->'mime') is distinct from 'string' or
       (fields->>'archived')::boolean then return invalid; end if;
    filename := request->>'name';
    mime := request->>'mime';
    if length(filename) not between 1 and 255 or filename ~ '[[:cntrl:]/\\:]' then return invalid; end if;
    if (request->>'content') !~ '^[A-Za-z0-9+/]+={0,2}$' then return invalid; end if;
    file_bytes := decode(request->>'content','base64');
    if octet_length(file_bytes) not between 1 and 2097152 or not (case
      when mime = 'application/pdf' and lower(filename) like '%.pdf' then substring(file_bytes for 5) = decode('255044462d','hex')
      when mime = 'image/png' and lower(filename) like '%.png' then substring(file_bytes for 8) = decode('89504e470d0a1a0a','hex')
      when mime = 'image/jpeg' and lower(filename) ~ '\.jpe?g$' then substring(file_bytes for 3) = decode('ffd8ff','hex')
      when (mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' and lower(filename) like '%.xlsx')
        or (mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' and lower(filename) like '%.docx')
        then substring(file_bytes for 4) = decode('504b0304','hex')
      else false end) then return invalid; end if;
    digest := sha256(file_bytes);
    fingerprint := sha256(convert_to(jsonb_build_array(actor,fields,filename,mime,encode(digest,'hex'))::text,'UTF8'));
    if saved.id is not null then
      if saved.creation_fingerprint <> fingerprint then return '{"status":"id_reused"}'; end if;
      return jsonb_build_object('status','saved','document',saved.metadata);
    end if;
    if exists (select 1 from xie_docs.documents d where d.organization_id = organization
        having count(*) >= 100 or coalesce(sum(d.bytes),0) + octet_length(file_bytes) > 31457280) then return '{"status":"quota"}'; end if;
    next_version := 1;
    entry_metadata := fields || jsonb_build_object('id',document_id,'organizationId',organization,'name',filename,'mime',mime,
      'size',octet_length(file_bytes),'sha256',encode(digest,'hex'),'createdBy',actor,'createdAt',changed,'updatedAt',changed,'version',1);
    insert into xie_docs.documents values (organization,document_id,entry_metadata,octet_length(file_bytes),fingerprint);
    insert into xie_docs.contents values (organization,document_id,file_bytes);
  end if;
  insert into xie_docs.revisions values (organization,document_id,next_version,actor,changed,entry_metadata);
  return jsonb_build_object('status','saved','document',entry_metadata);
exception when data_exception then return invalid;
end;
$$;
revoke all on function public.manage_organization_document(uuid,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.manage_organization_document(uuid,text,jsonb) to authenticated;
grant create on schema public to xie_document_writer;
alter function public.manage_organization_document(uuid,text,jsonb) owner to xie_document_writer;
revoke create on schema public from xie_document_writer;
