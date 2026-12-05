import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient } from '@supabase/supabase-js'

const id = randomUUID
const timestamp = '2026-06-03T09:30:00-05:00'
const flow = (parameterId, options = {}) => ({
  id: id(), parameterId, parameterCode: 'flow', parameterLabel: 'Caudal',
  parameterVersion: 1, unit: 'L/s', value: 0, ...options,
})

function creation(account, measurements = [flow(account.parameter)]) {
  return {
    protocolVersion: 1, operationId: id(), organizationId: account.org,
    aqueductId: account.aqueduct, plantId: account.plant, entityId: id(),
    operationType: 'create', baseVersion: 0, targetVersion: 1,
    record: { recordedAt: timestamp, responsibleName: 'Operador ficticio declarado', notes: '', maintenanceDescription: '' },
    measurements, revisionId: id(), reason: 'Creación ficticia', clientChangedAt: timestamp,
  }
}

function correction(request, version, changes = {}) {
  return {
    ...request, operationId: id(), revisionId: id(), operationType: 'update',
    baseVersion: version, targetVersion: version + 1, reason: 'Motivo ficticio de la corrección', ...changes,
  }
}

function beginLock(environment, statement) {
  const process = spawn('psql', ['-X', '-qAt', '-v', 'ON_ERROR_STOP=1'], {
    env: environment, stdio: ['pipe', 'pipe', 'ignore'],
  })
  const completion = new Promise(resolve => {
    process.once('exit', code => resolve(code))
    process.once('error', () => resolve(1))
  })
  const ready = new Promise((resolve, reject) => {
    let stdout = ''
    process.stdout.on('data', data => {
      stdout += data.toString()
      const match = stdout.match(/(\d+)\s+XIE_TRANSACTION_LOCKED/)
      if (match) resolve(Number(match[1]))
    })
    void completion.then(() => reject(new Error('La sesión de prueba se cerró antes de tomar el bloqueo.')))
  })
  process.stdin.on('error', () => {})
  process.stdin.write(`begin;
    select pg_backend_pid();
    ${statement}
    \\echo XIE_TRANSACTION_LOCKED
  `)
  // Competing transactions are observed through PostgreSQL rather than assumed from a fixed delay.
  const timer = AbortSignal.timeout(8000)
  const waited = Promise.race([ready, new Promise((_, reject) => {
    timer.addEventListener('abort', () => reject(new Error('No se pudo obtener el bloqueo de membresía.')), { once: true })
  })])
  return {
    ready: waited,
    async finish(commit) {
      process.stdin.end(commit ? 'commit;\n' : 'rollback;\n')
      assert.equal(await completion, 0)
    },
  }
}

export async function verifySyncRpc({ origin, publicKey, accounts, query, dbEnvironment }) {
  const client = () => createClient(origin, publicKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const signIn = async account => {
    const connection = client()
    const { data, error } = await connection.auth.signInWithPassword({ email: account.email, password: account.password })
    assert.ok(!error && data.session, 'Supabase Auth no emitió una sesión ordinaria.')
    return connection
  }
  const apply = async (connection, request) => {
    const result = await connection.rpc('apply_operation_log', { request })
    assert.ok(!result.error, 'RPC devolvió un error no estructurado: ' + (result.error?.code ?? ''))
    return result.data
  }
  const verify = async (connection, request, status, code) => {
    const response = await apply(connection, request)
    assert.equal(response.status, status)
    if (code) assert.equal(response.code, code)
    return response
  }
  const [a, b] = accounts
  const [userA, userB] = await Promise.all([signIn(a), signIn(b)])
  const facts = account => query(`select jsonb_build_object(
    'logs', (select jsonb_agg(to_jsonb(t) order by t.id) from public.operation_logs t where organization_id='${account.org}'),
    'measurements', (select jsonb_agg(to_jsonb(t) order by t.id) from public.measurements t where organization_id='${account.org}'),
    'revisions', (select jsonb_agg(to_jsonb(t) order by t.id) from public.log_revisions t where organization_id='${account.org}'),
    'receipts', (select jsonb_agg(to_jsonb(t) order by t.operation_id) from public.applied_operations t where organization_id='${account.org}')
  )`)

  console.log('RPC: validación y permisos')
  const first = creation(a, [flow(a.parameter), {
    ...flow(a.dosage), parameterCode: 'dosage', parameterLabel: 'Dosificación', unit: 'mg/L', productName: 'Producto ficticio',
  }])
  const before = [facts(a), facts(b)]
  const recover = async (connection, request) => {
    const result = await connection.rpc('recover_operation_log_receipt', { request })
    assert.ok(!result.error, 'Falló la consulta del recibo: ' + (result.error?.code ?? ''))
    return result.data
  }
  assert.deepEqual(await recover(userA, first), { status: 'no_receipt' })
  assert.deepEqual(await recover(userB, first), { status: 'forbidden' })
  const anonymousRecovery = await client().rpc('recover_operation_log_receipt', { request: first })
  assert.ok([401, 403].includes(anonymousRecovery.status))
  assert.deepEqual([facts(a), facts(b)], before)
  await verify(userB, first, 'forbidden')
  const anonymous = await client().rpc('apply_operation_log', { request: first })
  assert.ok([401, 403].includes(anonymous.status))
  for (const [table, row] of [
    ['operation_logs', { id: first.entityId }], ['measurements', { id: first.measurements[0].id }],
    ['log_revisions', { id: first.revisionId }], ['applied_operations', { operation_id: first.operationId }],
  ]) {
    const refused = await userA.from(table).insert(row)
    assert.equal(refused.status, 403)
    if (table === 'applied_operations') assert.equal((await userA.from(table).select('*')).status, 403)
  }
  await verify(userA, { ...first, baseVersion: 1, targetVersion: 2 }, 'validation_error')
  await verify(userA, { ...first, actorId: b.user }, 'validation_error')
  await verify(userA, { ...first, aqueductId: b.aqueduct }, 'validation_error')
  await verify(userA, { ...first, measurements: [] }, 'validation_error', 'required_measurement_missing')
  await verify(userA, { ...first, measurements: [first.measurements[0], flow(b.parameter)] }, 'validation_error', 'parameter_outside_plant')
  await verify(userA, { ...first, measurements: [first.measurements[0], flow(a.otherParameter)] }, 'validation_error', 'parameter_outside_plant')
  await verify(userA, { ...first, measurements: [first.measurements[0], flow(a.parameter)] }, 'validation_error')
  await verify(userA, { ...first, measurements: [flow(a.parameter, { value: 'NaN' })] }, 'validation_error')
  await verify(userA, { ...first, measurements: [flow(a.parameter, { value: null })] }, 'validation_error')
  await verify(userA, { ...first, measurements: [first.measurements[0], { ...first.measurements[1], productName: ' \t ' }] }, 'validation_error')
  await verify(userA, { ...first, measurements: [flow(a.parameter, { parameterVersion: 2 })] }, 'configuration_conflict')
  await verify(userA, { ...first, measurements: [flow(a.parameter, { parameterLabel: 'Otro' })] }, 'configuration_conflict')
  assert.deepEqual([facts(a), facts(b)], before)

  console.log('RPC: alta concurrente y recibos idempotentes')
  const acknowledgements = await Promise.all([apply(userA, first), apply(userA, first)])
  assert.deepEqual(acknowledgements.map(response => response.status).sort(), ['already_applied', 'applied'])
  const acceptedFacts = [facts(a), facts(b)]
  assert.equal((await recover(userA, first)).status, 'already_applied')
  assert.deepEqual(await recover(userA, { ...first, reason: 'Otro motivo ficticio' }),
    { status: 'validation_error', code: 'operation_id_reused' })
  assert.deepEqual(await recover(userB, first), { status: 'forbidden' })
  assert.deepEqual([facts(a), facts(b)], acceptedFacts)
  const original = acknowledgements.find(response => response.status === 'applied')
  const retry = { ...original, status: 'already_applied' }
  assert.deepEqual(acknowledgements.find(response => response.status === 'already_applied'), retry)
  assert.deepEqual(await apply(userA, {
    ...first, clientChangedAt: '2026-06-03T14:30:00.000Z',
    measurements: first.measurements.toReversed().map(reading => ({ ...reading, samplingPoint: null })),
  }), retry)
  const afterFirst = facts(a)
  assert.ok(afterFirst.measurements.some(row => row.log_id === first.entityId && row.value === 0))
  assert.equal(afterFirst.revisions.filter(row => row.log_id === first.entityId).length, 1)
  const firstReceipt = afterFirst.receipts.find(row => row.operation_id === first.operationId)
  assert.equal(firstReceipt.actor_id, a.user)
  assert.equal(firstReceipt.entity_id, first.entityId)
  assert.equal(firstReceipt.operation_type, 'create')
  assert.equal(firstReceipt.base_version, 0)
  assert.equal(firstReceipt.target_version, 1)
  assert.match(firstReceipt.request_fingerprint, /^\\x[0-9a-f]{64}$/)
  assert.deepEqual(firstReceipt.acknowledgement, original)
  assert.equal(Date.parse(firstReceipt.applied_at), Date.parse(original.appliedAt))
  await verify(userA, { ...first, record: { ...first.record, notes: 'Reuso inválido' } }, 'validation_error', 'operation_id_reused')
  await verify(userB, { ...creation(b), operationId: first.operationId }, 'forbidden')
  await verify(userB, correction({ ...creation(b), entityId: first.entityId }, 1), 'conflict', 'not_found')
  await verify(userA, correction(first, 1, { targetVersion: 3 }), 'validation_error')
  await verify(userA, correction(first, 1, { reason: ' \n\t ' }), 'validation_error')
  assert.deepEqual(facts(a), afterFirst)
  assert.deepEqual(facts(b), before[1])

  console.log('RPC: correcciones concurrentes, instantáneas históricas y rollback')
  query(`with update_config as (update public.plant_parameters set label='Caudal nuevo', unit='m³/h', version=2
    where id='${a.parameter}' returning 1) select to_jsonb(count(*)) from update_config`)
  const changedReadings = [ { ...first.measurements[0], value: 3.5 } ]
  const edit = correction(first, 1, { measurements: changedReadings, record: { ...first.record, notes: 'Corrección ficticia' } })
  const competing = correction(first, 1, { measurements: changedReadings, reason: 'Corrección ficticia alternativa' })
  const race = await Promise.all([apply(userA, edit), apply(userA, competing)])
  assert.deepEqual(race.map(response => response.status).sort(), ['applied', 'conflict'])
  const conflict = race.find(response => response.status === 'conflict')
  assert.equal(conflict.serverVersion, 2)
  assert.equal(conflict.serverSnapshot.log.version, 2)
  assert.equal(conflict.serverSnapshot.measurements[0].unit, 'L/s')
  const winning = race[0].status === 'applied' ? edit : competing
  const afterEdit = facts(a)
  const revisions = afterEdit.revisions.filter(row => row.log_id === first.entityId).sort((l, r) => l.version - r.version)
  assert.equal(revisions.length, 2)
  assert.equal(revisions[0].snapshot.measurements.find(row => row.parameterCode === 'flow').value, 0)
  assert.equal(revisions[1].id, winning.revisionId)
  assert.equal(revisions[1].changed_by, a.user)
  assert.equal(revisions[1].reason, winning.reason)
  assert.equal(revisions[1].snapshot.measurements.length, 1)
  assert.equal(revisions[1].snapshot.measurements[0].parameterLabel, 'Caudal')
  assert.equal(revisions[1].snapshot.measurements[0].parameterVersion, 1)
  assert.equal(revisions[1].snapshot.measurements[0].value, 3.5)
  assert.equal(revisions[1].snapshot.log.responsibleName, first.record.responsibleName)
  assert.equal(revisions[1].snapshot.log.version, 2)
  assert.equal(afterEdit.receipts.filter(row => row.entity_id === first.entityId).length, 2)
  assert.deepEqual(await apply(userA, first), retry)

  await verify(userA, creation(a), 'configuration_conflict', 'unverified_parameter_version')
  await verify(userA, correction(first, 2, {
    measurements: [{ ...changedReadings[0], parameterLabel: 'Etiqueta inválida' }],
  }), 'configuration_conflict', 'snapshot_mismatch')
  await verify(userA, correction(first, 2, {
    revisionId: first.revisionId, measurements: [{ ...changedReadings[0], value: 99 }],
  }), 'validation_error', 'aggregate_constraint')
  assert.deepEqual(facts(a), afterEdit, 'El fallo después de escribir las mediciones debe revertir todo.')

  console.log('RPC: revocación concurrente y reintentos sin acceso')
  const revocation = beginLock(dbEnvironment,
    `update public.organization_members set active=false where organization_id='${a.org}' and user_id='${a.user}';`)
  let committed = false
  let pending
  try {
    const blocker = await revocation.ready
    pending = apply(userA, correction(first, 2, { measurements: changedReadings }))
    // The rejected promise is observed below after the revocation transaction closes.
    void pending.catch(() => {})
    let blocked = false
    for (let attempt = 0; attempt < 60 && !blocked; attempt++) {
      blocked = query(`select to_jsonb(exists(select 1 from pg_stat_activity where ${blocker} = any(pg_blocking_pids(pid))))`)
      if (!blocked) await delay(70)
    }
    assert.ok(blocked, 'La escritura debe esperar el lock de la membresía.')
    committed = true
  } finally {
    await revocation.finish(committed)
  }
  assert.deepEqual(await pending, { status: 'forbidden' })
  assert.deepEqual(await apply(userA, first), { status: 'forbidden' })
  await verify(userA, creation(a), 'forbidden')
  assert.deepEqual(facts(a), afterEdit)
  assert.deepEqual(facts(b), before[1])
  // Restore test provisioning for the existing authentication browser regression.
  query(`with restored as (update public.organization_members set active=true
    where organization_id='${a.org}' and user_id='${a.user}' returning 1) select to_jsonb(count(*)) from restored`)
  const fetchPage = async (current, after, size = 1) => {
    const { data, error } = await current.rpc('pull_operation_log_changes', {
      organization: a.org, cursor_position: after, page_size: size,
    })
    assert.ok(!error, 'No se obtuvo la página real del diario.')
    return data
  }
  assert.deepEqual(await fetchPage(userB, '0'), { status: 'forbidden' })
  const firstPage = await fetchPage(userA, '0')
  assert.equal(firstPage.nextCursor, '1')
  assert.equal(firstPage.hasMore, true)
  assert.equal(firstPage.changes[0].operationId, first.operationId)
  const secondPage = await fetchPage(userA, '1')
  assert.equal(secondPage.changes[0].version, 2)
  assert.equal(secondPage.hasMore, false)
  const fresh = () => creation(a, [flow(a.parameter, {
    parameterLabel: 'Caudal nuevo', unit: 'm³/h', parameterVersion: 2,
  })])
  const journalLock = beginLock(dbEnvironment, `do $lock$ begin perform 1
    from xie_sync.change_heads where organization_id='${a.org}' for update; end $lock$;`)
  let pendingWrites
  try {
    const blocker = await journalLock.ready
    pendingWrites = Promise.all([apply(userA, fresh()), apply(userA, fresh())])
    void pendingWrites.catch(() => {})
    let waiting = false
    for (let attempt = 0; attempt < 60 && !waiting; attempt++) {
      waiting = query(`select to_jsonb(exists(select 1 from pg_stat_activity where ${blocker} = any(pg_blocking_pids(pid))))`)
      if (!waiting) await delay(70)
    }
    assert.ok(waiting, 'Una escritura real debe esperar el contador transaccional.')
    const beforeCommit = await fetchPage(userA, '2', 2)
    assert.equal(beforeCommit.nextCursor, '2')
    assert.deepEqual(beforeCommit.changes, [])
  } finally {
    await journalLock.finish(true)
  }
  const advancing = await pendingWrites
  assert.ok(advancing.every(item => item.status === 'applied'))
  const committedPage = await fetchPage(userA, '2', 2)
  assert.equal(committedPage.nextCursor, '4')
  assert.deepEqual(committedPage.changes.map(item => item.position), ['3', '4'])
  assert.deepEqual(new Set(committedPage.changes.map(item => item.operationId)), new Set(advancing.map(item => item.operationId)))
  assert.deepEqual(await fetchPage(userA, '2', 2), committedPage)
  console.log('Diario: pasaron concurrencia, aislamiento y paginación real.')
  console.log('RPC: todas las comprobaciones con sesiones ordinarias pasaron.')
}
