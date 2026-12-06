// @vitest-environment node
import { readdir, readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, test } from 'vitest'
import { publicSupabaseConfig } from '../src/infrastructure/public-config'
import { plantConfigurationHistory, plantConfigurationRequest, plantConfigurationResult, plantConfigurationSnapshot } from '../src/domain/plant-configuration'

test('aplica y lee el contrato de configuración versionada con una sesión ordinaria', async () => {
  const pg = new PGlite()
  const [actor, organizationId, aqueduct, plantId, parameter, requestId] = Array.from({ length: 6 }, () => crypto.randomUUID())
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role;
      create schema auth; create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;`)
    const migrations = 'supabase/migrations/'
    for (const name of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
      await pg.exec(await readFile(migrations + name, 'utf8'))
    }
    await pg.exec(`insert into auth.users values ('${actor}');
      insert into public.organizations (id, name) values ('${organizationId}', 'Organización ficticia');
      insert into public.aqueducts (id, organization_id, name) values ('${aqueduct}', '${organizationId}', 'Acueducto ficticio');
      insert into public.plants (id, organization_id, aqueduct_id, name) values ('${plantId}', '${organizationId}', '${aqueduct}', 'PTAP ficticia');
      insert into public.organization_members (organization_id, user_id, active) values ('${organizationId}', '${actor}', true);
      select set_config('request.jwt.claim.sub', '${actor}', false);
      set role authenticated;`)
    const request = plantConfigurationRequest.parse({ protocolVersion: 1, requestId, organizationId, plantId,
      expectedVersion: 1, reason: ' Configuración ficticia ', changes: [{ action: 'create', id: parameter,
        code: 'ph', label: ' pH ', unit: '', displayOrder: 0, active: true, required: false, productName: null }],
    })
    const apply = async () => plantConfigurationResult.parse((await pg.query<{ data: unknown }>(
      'select public.apply_plant_parameter_config($1::jsonb) as data', [JSON.stringify(request)])).rows[0].data)
    expect(await apply()).toEqual({ status: 'forbidden' })
    await pg.exec('reset role; update public.organization_members set can_manage_parameters = true; set role authenticated;')
    expect(await apply()).toEqual({ status: 'applied', requestId, changed: true, version: 2 })
    expect(await apply()).toEqual({ status: 'already_applied', requestId, changed: true, version: 2 })
    const read = async (rpc: 'read_plant_parameter_config' | 'read_plant_parameter_revisions') =>
      (await pg.query<{ data: unknown }>('select public.' + rpc + '($1::uuid, $2::uuid) as data', [organizationId, plantId])).rows[0].data
    expect(plantConfigurationSnapshot.parse(await read('read_plant_parameter_config'))).toMatchObject({
      version: 2, parameters: [{ id: parameter, unit: '', label: 'pH', version: 1 }],
    })
    expect(plantConfigurationHistory.parse(await read('read_plant_parameter_revisions'))).toMatchObject({
      revisions: [{ actorId: actor, previousVersion: 1, version: 2, reason: request.reason, before: [], after: [{ id: parameter }] }],
    })
    expect(plantConfigurationRequest.safeParse({ ...request, actorId: actor }).success).toBe(false)
    const entityId = crypto.randomUUID()
    const time = '2026-12-05T12:00:00.000Z'
    const operation = (id: string, baseVersion: number, measurements: unknown[]) => ({
      protocolVersion: 1, operationId: crypto.randomUUID(), revisionId: crypto.randomUUID(), organizationId,
      aqueductId: aqueduct, plantId, entityId: id, operationType: baseVersion ? 'update' : 'create',
      baseVersion, targetVersion: baseVersion + 1, clientChangedAt: time, reason: 'Cambio ficticio', measurements,
      record: { recordedAt: time, responsibleName: 'Operador ficticio', notes: '', maintenanceDescription: '' },
    })
    const submit = async (input: ReturnType<typeof operation>) => (await pg.query<{ data: unknown }>(
      'select public.apply_operation_log($1::jsonb) as data', [JSON.stringify(input)])).rows[0].data
    const retire = async (input: ReturnType<typeof operation>) => (await pg.query<{ data: unknown }>(
      'select public.resolve_or_retire_operation_log($1::jsonb) as data', [JSON.stringify(input)])).rows[0].data
    const original = operation(entityId, 0, [])
    expect(await submit(original)).toMatchObject({ status: 'applied' })
    expect(await retire(original)).toMatchObject({ status: 'already_applied', operationId: original.operationId })
    const delayed = operation(crypto.randomUUID(), 0, [])
    const beforeRetire = await pg.query('select public.recover_operation_log_receipt($1::jsonb) as result', [JSON.stringify(delayed)])
    expect(beforeRetire.rows).toEqual([{ result: { status: 'no_receipt' } }])
    const retired = await retire(delayed)
    expect(retired).toMatchObject({ status: 'retired', operationId: delayed.operationId, revisionId: delayed.revisionId })
    expect(await retire(delayed)).toEqual(retired)
    expect(await submit(delayed)).toEqual(retired)
    expect(await submit({ ...delayed, reason: 'Otro motivo' })).toMatchObject({ code: 'operation_id_reused' })
    expect(await retire({ ...operation(crypto.randomUUID(), 0, []), plantId: crypto.randomUUID() })).toMatchObject({ status: 'forbidden' })
    await expect(pg.query('select * from xie_sync.retired_operations')).rejects.toThrow(/permission denied/)
    const enable = { ...request, requestId: crypto.randomUUID(), expectedVersion: 2,
      changes: [{ ...request.changes[0], action: 'update', required: true }] }
    await pg.query('select public.apply_plant_parameter_config($1::jsonb)', [JSON.stringify(enable)])
    expect(await submit(operation(entityId, 1, []))).toMatchObject({ status: 'applied' })
    const next = crypto.randomUUID()
    expect(await submit(operation(next, 0, []))).toMatchObject({ code: 'required_measurement_missing' })
    expect(await submit(operation(next, 0, [{ id: crypto.randomUUID(), parameterId: parameter, parameterCode: 'ph',
      parameterLabel: 'pH', unit: '', parameterVersion: 1, value: 7 }]))).toMatchObject({ status: 'applied' })
    expect(await submit(operation(next, 1, []))).toMatchObject({ code: 'required_measurement_missing' })
    const policies = await pg.query('select id, original_required_parameter_ids from public.operation_logs')
    expect(policies.rows).toEqual(expect.arrayContaining([
      { id: entityId, original_required_parameter_ids: [] }, { id: next, original_required_parameter_ids: [parameter] },
    ]))
    const docs = async (action: string, body: object = {}, tenant = organizationId) =>
      (await pg.query<{ data: unknown }>('select public.manage_organization_document($1,$2,$3) as data',
        [tenant, action, JSON.stringify(body)])).rows[0].data
    const file = Buffer.from('%PDF-1.4\nArchivo ilustrativo')
    const docId = crypto.randomUUID()
    const fields = { title: 'Ficha ficticia', description: 'Demo', category: 'interna', aqueductId: aqueduct, plantId,
      documentDate: null, expiresOn: '2027-01-01', archived: false }
    const creation = { id: docId, fields, name: 'ficha.pdf', mime: 'application/pdf', content: file.toString('base64') }
    await pg.exec('reset role; update public.organization_members set can_manage_parameters = false; set role authenticated;')
    const created = await docs('create', creation)
    expect(created).toMatchObject({ status: 'saved', document: { id: docId, version: 1, size: file.length, createdBy: actor } })
    expect(await docs('create', creation)).toEqual(created)
    expect(await docs('create', { ...creation, fields: { ...fields, title: 'Otro título' } })).toEqual({ status: 'id_reused' })
    expect(await docs('list')).toMatchObject({ status: 'listed', documents: [{ id: docId }] })
    expect(JSON.stringify(await docs('list'))).not.toContain(creation.content)
    expect(await docs('download', { id: docId })).toEqual({ status: 'downloaded', id: docId, content: creation.content })
    const activities = async (action: string, body: object = {}, tenant = organizationId) =>
      (await pg.query<{ data: unknown }>('select public.manage_organization_activity($1,$2,$3) as data',
        [tenant, action, JSON.stringify(body)])).rows[0].data
    const activityId = crypto.randomUUID()
    const planFields = { ...fields, dueDate: '2028-02-29', responsible: 'Gestor ficticio', documentId: docId, state: 'pending' }
    const activity = { id: activityId, requestId: activityId, expectedVersion: 0, fields: {
      title: planFields.title, category: planFields.category, description: planFields.description,
      aqueductId: planFields.aqueductId, plantId: planFields.plantId, dueDate: planFields.dueDate,
      responsible: planFields.responsible, documentId: planFields.documentId, state: planFields.state,
    } }
    const initialActivity = await activities('save', activity)
    expect(initialActivity).toMatchObject({ status: 'saved', activity: { ...activity.fields, version: 1, createdBy: actor, completedAt: null } })
    expect(await activities('save', activity)).toEqual(initialActivity)
    expect(await activities('save', { ...activity, fields: { ...activity.fields, responsible: 'Otra intención' } }))
      .toEqual({ status: 'id_reused' })
    const editActivity = (expectedVersion: number, state: string) => ({
      ...activity, expectedVersion, requestId: crypto.randomUUID(), fields: { ...activity.fields, state },
    })
    const complete = editActivity(1, 'completed')
    const completed = await activities('save', complete)
    expect(completed).toMatchObject({ status: 'saved', activity: { version: 2, completedAt: expect.any(String), plantId } })
    expect(await activities('save', complete)).toEqual(completed)
    expect(await activities('save', editActivity(1, 'archived'))).toEqual({ status: 'conflict' })
    expect(await activities('save', editActivity(2, 'archived'))).toMatchObject({ status: 'saved', activity: { state: 'archived' } })
    expect(await activities('save', editActivity(3, 'pending'))).toMatchObject({ status: 'saved', activity: { state: 'pending', completedAt: null, plantId } })
    expect(await activities('list')).toMatchObject({ status: 'listed', activities: [{ id: activityId, version: 4 }] })
    expect(await activities('list', {}, crypto.randomUUID())).toEqual({ status: 'forbidden' })
    const otherId = crypto.randomUUID()
    expect(await activities('save', { ...activity, id: otherId, requestId: otherId, fields: { ...activity.fields, documentId: otherId } }))
      .toEqual({ status: 'invalid' })
    expect(await docs('download', { id: docId }, crypto.randomUUID())).toEqual({ status: 'forbidden' })
    expect(await docs('create', { ...creation, id: crypto.randomUUID(), fields: { ...fields, aqueductId: crypto.randomUUID() } }))
      .toEqual({ status: 'invalid' })
    expect(await docs('create', { ...creation, id: crypto.randomUUID(), content: 'eGll' })).toEqual({ status: 'invalid' })
    const oversized = Buffer.alloc(2 * 1024 * 1024 + 1)
    file.copy(oversized)
    expect(await docs('create', { ...creation, id: crypto.randomUUID(), content: oversized.toString('base64') }))
      .toEqual({ status: 'invalid' })
    expect(await docs('update', { id: docId, fields: { ...fields, archived: true }, expectedVersion: 1 }))
      .toMatchObject({ status: 'saved', document: { archived: true, version: 2 } })
    expect(await docs('update', { id: docId, fields, expectedVersion: 1 })).toEqual({ status: 'conflict' })
    expect(await docs('update', { id: docId, fields, expectedVersion: 2 })).toMatchObject({ status: 'saved', document: { archived: false, version: 3 } })
    expect(await docs('download', { id: docId })).toEqual({ status: 'downloaded', id: docId, content: creation.content })
    await expect(pg.query('select * from xie_docs.contents')).rejects.toThrow(/permission denied/)
    await pg.exec('reset role; update public.organization_members set active = false; set role authenticated;')
    expect(await docs('list')).toEqual({ status: 'forbidden' })
    expect(await activities('list')).toEqual({ status: 'forbidden' })
    await pg.exec('reset role; set role anon;')
    await expect(docs('list')).rejects.toThrow(/permission denied/)
    await expect(activities('list')).rejects.toThrow(/permission denied/)
  } finally { await pg.close() }
}, 30_000)

test('ejecuta la migración y verifica RLS con roles PostgreSQL ordinarios', async () => {
  const pg = new PGlite()
  try {
    // Supabase normally supplies these roles and maps verified JWT claims into the SQL session.
    await pg.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated;
    `)
    const migrations = 'supabase/migrations/'
    for (const name of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
      if (name.endsWith('_ptap_change_journal.sql')) {
        await pg.exec(`
          insert into auth.users values ('20000000-0000-4000-8000-000000000001');
          insert into public.organizations (id,name) values ('20000000-0000-4000-8000-000000000002','Legado ficticio');
          insert into public.organization_members (organization_id,user_id,active)
            values ('20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000001',true);
          insert into public.aqueducts (id,organization_id,name) values
            ('20000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000002','Acueducto ficticio');
          insert into public.plants (id,organization_id,aqueduct_id,name) values
            ('20000000-0000-4000-8000-000000000004','20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003','PTAP');
          insert into public.operation_logs (id,organization_id,aqueduct_id,plant_id,recorded_at,responsible_name,version) values
            ('20000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000003',
             '20000000-0000-4000-8000-000000000004',now(),'Operador ficticio',3);
        `)
      }
      await pg.exec(await readFile(migrations + name, 'utf8'))
    }
    await pg.exec(await readFile('tests/sql/tenant-rls.sql', 'utf8'))
    await pg.exec(await readFile('tests/sql/sync-protocol.sql', 'utf8'))
    await pg.exec(`set role authenticated;
      select set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000001',false);`)
    const legacy = await pg.query(`select public.pull_operation_log_changes(
      '20000000-0000-4000-8000-000000000002','0',1) as page`)
    expect((await pg.query(`select original_required_parameter_ids from public.operation_logs
      where id = '20000000-0000-4000-8000-000000000005'`)).rows).toEqual([{ original_required_parameter_ids: null }])
    expect(legacy.rows).toMatchObject([{ page: {
      status: 'ok', nextCursor: '1', hasMore: false,
      changes: [{ kind: 'bootstrap', version: 3, revisionId: null, revisions: [] }],
    } }])
    const empty = await pg.query(`select public.pull_operation_log_changes(
      '20000000-0000-4000-8000-000000000002','1',1) as page`)
    expect(empty.rows).toMatchObject([{ page: { status: 'ok', nextCursor: '1', hasMore: false, changes: [] } }])
    const invalid = await pg.query(`select public.pull_operation_log_changes(
      '20000000-0000-4000-8000-000000000002','2',1) as page`)
    expect(invalid.rows).toMatchObject([{ page: { status: 'validation_error', code: 'invalid_cursor' } }])
  } finally {
    await pg.close()
  }
}, 30_000)

test('aprovisiona solo la demo dedicada, sin duplicar ni reactivar membresías', async () => {
  const pg = new PGlite()
  try {
    await pg.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
    `)
    const migrations = 'supabase/migrations/'
    for (const name of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
      await pg.exec(await readFile(migrations + name, 'utf8'))
    }
    const sql = await readFile('scripts/provision-hosted-demo.sql', 'utf8')
    await expect(pg.exec(sql)).rejects.toThrow(/no corresponde/)
    await pg.exec(`rollback;
      insert into auth.users (email, email_confirmed_at) values
        ('xie-frailejon-1@example.com', now()), ('xie-frailejon-2@example.com', now()), ('xie-arrayanes-1@example.com', now());
    `)
    await pg.exec(sql)
    await pg.exec(sql)
    expect((await pg.query(`
      select (select count(*)::int from public.organizations) as organizations,
        (select count(*)::int from public.organization_members) as gestores,
        (select count(*)::int from public.plant_parameters) as parameters
    `)).rows).toEqual([{ organizations: 2, gestores: 3, parameters: 6 }])
    await pg.exec(`
      select set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'xie-arrayanes-1@example.com'), false);
      set role authenticated;
    `)
    expect((await pg.query('select name from public.organizations')).rows)
      .toEqual([{ name: 'Acueducto comunitario Los Arrayanes — Demo' }])
    await pg.exec('reset role; update public.organization_members set active = false')
    await expect(pg.exec(sql)).rejects.toThrow(/no corresponde/)
    await pg.exec('rollback')
    expect((await pg.query('select count(*)::int as active from public.organization_members where active')).rows)
      .toEqual([{ active: 0 }])
  } finally { await pg.close() }
}, 30_000)

test('acepta claves públicas y rechaza claves privilegiadas y orígenes inseguros', () => {
  const origin = 'https://example.invalid'
  const jwt = (role: string) => 'header.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.signature'
  expect(publicSupabaseConfig(origin, 'sb_publishable_fixture')).toEqual({ url: origin, key: 'sb_publishable_fixture' })
  expect(publicSupabaseConfig('http://127.0.0.1:54321', jwt('anon'))).not.toBeNull()
  expect(publicSupabaseConfig(origin, jwt('service_role'))).toBeNull()
  expect(publicSupabaseConfig(origin, 'sb_secret_fixture')).toBeNull()
  expect(publicSupabaseConfig('http://example.invalid', jwt('anon'))).toBeNull()
  expect(publicSupabaseConfig('https://example.invalid?private=value', jwt('anon'))).toBeNull()
})
