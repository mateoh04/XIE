import { spawn, spawnSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { createClient } from '@supabase/supabase-js'
import { verifySyncRpc } from './sync-rpc-tests.mjs'

function localUrl(value, protocol, defaultPort) {
  const url = new URL(value)
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.protocol !== protocol || url.port !== defaultPort ||
      url.search || url.hash) throw new Error('Se requiere la instancia local aislada de XIE.')
  return url
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.status !== 0) throw new Error('Falló el paso ' + command)
}

async function ready(origin, publicKey) {
  for (let attempt = 0; attempt < 40; attempt++) {
    try {
      const responses = await Promise.all(['/auth/v1/health', '/rest/v1/'].map(path =>
        fetch(origin + path, { headers: { apikey: publicKey }, signal: AbortSignal.timeout(2500) })))
      if (responses.every(response => response.ok)) return
    } catch {
      // Services can still be starting.
    }
    await setTimeout(1500)
  }
  throw new Error('Auth o Data API no respondieron en la instancia local.')
}

function executions(suites) {
  return suites.flatMap(suite => [
    ...(suite.specs ?? []).flatMap(spec => spec.tests),
    ...executions(suite.suites ?? []),
  ])
}

async function membershipFixture(query, account) {
  const secret = randomBytes(32).toString('base64url')
  const setActive = active => query(`with changed as (update public.organization_members set active=${active}
    where organization_id='${account.org}' and user_id='${account.user}' returning 1) select to_jsonb(count(*)) from changed`)
  const server = createServer((request, response) => {
    if (request.method !== 'POST' || !['/' + secret + '/revoke', '/' + secret + '/restore'].includes(request.url)) {
      response.writeHead(404).end()
      return
    }
    try {
      response.writeHead(setActive(request.url.endsWith('/restore')) === 1 ? 204 : 500).end()
    } catch { response.writeHead(500).end() }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/' + secret,
    close: async () => {
      await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
      setActive(true)
    },
  }
}

async function main() {
  const result = spawnSync('supabase', ['status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  if (result.status !== 0) throw new Error('Inicia Supabase local con la CLI antes de ejecutar la integración.')
  const status = JSON.parse(result.stdout)
  const api = localUrl(status.API_URL, 'http:', '54321')
  const database = localUrl(status.DB_URL, 'postgresql:', '54322')
  if (api.username || api.password || api.pathname !== '/' || database.pathname !== '/postgres') {
    throw new Error('La URL no corresponde al proyecto local de XIE.')
  }
  const publicKey = status.ANON_KEY || status.PUBLISHABLE_KEY
  const adminKey = status.SERVICE_ROLE_KEY || status.SECRET_KEY
  if (!publicKey || !adminKey || publicKey === adminKey) throw new Error('Faltan claves locales diferenciadas.')
  const dbEnvironment = {
    ...process.env, PGHOST: database.hostname.replace(/^\[|\]$/g, ''), PGPORT: database.port,
    PGDATABASE: 'postgres', PGUSER: decodeURIComponent(database.username), PGPASSWORD: decodeURIComponent(database.password),
    PGSSLMODE: 'disable',
  }
  await ready(api.origin, publicKey)
  run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-f', 'tests/sql/tenant-rls.sql'], { env: dbEnvironment })
  run('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-f', 'tests/sql/sync-protocol.sql'], { env: dbEnvironment })

  const admin = createClient(api.origin, adminKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const accounts = []
  for (const suffix of ['A', 'B', 'C', 'D']) {
    const email = 'operador-' + randomUUID() + '@example.test'
    const password = randomBytes(32).toString('base64url')
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
    if (error || !data.user || !/^[0-9a-f-]{36}$/i.test(data.user.id)) throw new Error('No se pudo provisionar una cuenta ficticia.')
    if (suffix === 'D') {
      accounts.push({ ...accounts[2], email, password, user: data.user.id })
      continue
    }
    accounts.push({
      email, password, user: data.user.id, organization: 'Organización ficticia ' + suffix + ' ' + randomUUID(),
      org: randomUUID(), aqueduct: randomUUID(), plant: randomUUID(), log: randomUUID(),
      parameter: randomUUID(), dosage: randomUUID(), otherPlant: randomUUID(), otherParameter: randomUUID(),
    })
  }
  const sql = accounts.slice(0, 3).map(account => `
    insert into public.organizations (id, name) values ('${account.org}', '${account.organization}');
    insert into public.organization_members (organization_id, user_id, active) values ('${account.org}', '${account.user}', true);
    insert into public.aqueducts (id, organization_id, name) values ('${account.aqueduct}', '${account.org}', 'Acueducto ficticio');
    insert into public.plants (id, organization_id, aqueduct_id, name) values ('${account.plant}', '${account.org}', '${account.aqueduct}', 'PTAP ficticia');
    insert into public.plants (id, organization_id, aqueduct_id, name)
      values ('${account.otherPlant}', '${account.org}', '${account.aqueduct}', 'Otra PTAP ficticia');
    insert into public.plant_parameters (id, organization_id, plant_id, code, label, unit, required) values
      ('${account.parameter}', '${account.org}', '${account.plant}', 'flow', 'Caudal', 'L/s', true),
      ('${account.dosage}', '${account.org}', '${account.plant}', 'dosage', 'Dosificación', 'mg/L', false),
      ('${account.otherParameter}', '${account.org}', '${account.otherPlant}', 'flow', 'Caudal', 'L/s', false);
    insert into public.operation_logs (id, organization_id, aqueduct_id, plant_id, recorded_at, responsible_name)
      values ('${account.log}', '${account.org}', '${account.aqueduct}', '${account.plant}', now(), 'Operador ficticio');
  `).join('\n') + `insert into public.organization_members (organization_id, user_id, active)
    values ('${accounts[3].org}', '${accounts[3].user}', true);`
  run('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1'], {
    env: dbEnvironment, input: 'begin;\n' + sql + '\ncommit;', stdio: ['pipe', 'ignore', 'pipe'],
  })

  const query = sql => {
    const result = spawnSync('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
      env: dbEnvironment, input: sql + ';\n', encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'],
    })
    if (result.status !== 0) throw new Error('Falló el paso de verificación SQL del RPC.')
    return JSON.parse(result.stdout)
  }
  const directory = await mkdtemp(join(tmpdir(), 'xie-integration-'))
  const reportPath = join(directory, 'results.json')
  const membership = await membershipFixture(query, accounts[0])
  try {
    const browserEnvironment = {
      ...process.env, XIE_AUTH_E2E: '1',
      VITE_SUPABASE_URL: api.origin, VITE_SUPABASE_PUBLISHABLE_KEY: publicKey,
      PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath,
      XIE_TEST_MEMBERSHIP_FIXTURE: membership.url,
    }
    for (const [index, suffix] of ['A', 'B', 'C', 'D'].entries()) {
      const account = accounts[index]
      for (const [field, value] of Object.entries(account)) {
        browserEnvironment['XIE_TEST_' + field.toUpperCase() + '_' + suffix] = value
      }
    }
    // Only the public key and the ephemeral ordinary-account credentials reach Playwright.
    const verification = spawn(process.execPath, [process.env.npm_execpath, 'run', 'test:e2e', '--',
      'tests/e2e/supabase-auth.spec.ts', 'tests/e2e/protected-workspace.spec.ts', 'tests/e2e/bidirectional-sync.spec.ts',
      '--reporter=json', '--workers=1'], {
      env: browserEnvironment, stdio: ['ignore', 'ignore', 'ignore'],
    })
    const [exitCode] = await once(verification, 'exit')
    const reportText = await readFile(reportPath, 'utf8').catch(error => {
      if (error.code === 'ENOENT') throw new Error('Falló el paso Playwright antes de generar su reporte.')
      throw error
    })
    const report = JSON.parse(reportText)
    const tests = executions(report.suites)
    for (const test of tests) {
      const result = test.results.at(-1)
      const location = result?.error?.location
      const milestone = test.annotations?.filter(item => item.type === 'sync-checkpoint').at(-1)?.description
      console.log(test.projectName + ': ' + (result?.status ?? 'not run') +
        (location ? ' (' + basename(location.file) + ':' + location.line + ')' : '') +
        (result?.status !== 'passed' && milestone ? ' · ' + milestone : ''))
    }
    const passed = tests.filter(test => test.status === 'expected' && test.results.some(result => result.status === 'passed'))
    if (exitCode !== 0 || tests.length !== 6 ||
        !['Chromium', 'Móvil'].every(project => passed.filter(test => test.projectName === project).length === 3) ||
        report.stats.skipped !== 0 || report.stats.unexpected !== 0) {
      const totals = query(`select jsonb_build_object(
        'receipts', (select count(*) from public.applied_operations where organization_id='${accounts[2].org}'),
        'records', (select count(*) from public.operation_logs where organization_id='${accounts[2].org}'))`)
      console.log('Fixture multidispositivo: ' + totals.receipts + ' acuses y ' + totals.records + ' registros.')
      throw new Error('Deben pasar las seis ejecuciones autenticadas de Playwright sin omisiones.')
    }
    const coherent = query(`select to_jsonb(count(*) >= 4 and bool_and(
      l.version = (select count(*) from public.applied_operations r where (r.organization_id,r.entity_id) = (l.organization_id,l.id))
      and l.version = (select count(*) from public.log_revisions r where (r.organization_id,r.log_id) = (l.organization_id,l.id))
    )) from public.operation_logs l where l.organization_id='${accounts[2].org}' and l.id <> '${accounts[2].log}'`)
    if (!coherent) throw new Error('Falló el paso de verificar recibos y revisiones multidispositivo.')
    console.log('Supabase Auth, bóveda y sincronización: pasaron seis escenarios autenticados sin omisiones.')
  } finally {
    await membership.close()
    await unlink(reportPath).catch(error => { if (error.code !== 'ENOENT') throw error })
    await rmdir(directory)
  }
  await verifySyncRpc({ origin: api.origin, publicKey, accounts, query, dbEnvironment })
}

try {
  await main()
} catch (error) {
  // Keep credential-bearing service responses and browser reports out of logs.
  const testLocation = error instanceof Error && error.stack?.match(/sync-rpc-tests\.mjs:\d+:\d+/)
  if (testLocation) console.error('Comprobación RPC fallida en ' + testLocation[0])
  if (error instanceof Error && /^(Falló el paso |Se requiere |Inicia Supabase |La URL |Faltan claves |Auth o Data |No se pudo provisionar |Deben pasar )/.test(error.message)) {
    console.error(error.message)
  } else {
    console.error('Falló la integración local. Revisa la configuración y la disponibilidad de los servicios.')
  }
  process.exitCode = 1
}
