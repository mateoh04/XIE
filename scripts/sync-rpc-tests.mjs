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
    assert.equal(response.status, status, `El RPC devolvió ${response.status}/${response.code ?? 'sin código'}; se esperaba ${status}/${code ?? 'sin código'}.`)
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

  console.log('Configuración PTAP: permisos, auditoría y concurrencia')
  const [, , c, d] = accounts
  const [manager, peer] = await Promise.all([signIn(c), signIn(d)])
  const config = (expectedVersion, changes) => ({
    protocolVersion: 1, requestId: id(), organizationId: c.org, plantId: c.plant,
    expectedVersion, changes, reason: 'Ajuste ficticio de configuración',
  })
  const parameter = {
    action: 'update', id: c.parameter, code: 'flow', label: 'Caudal', unit: 'L/s',
    displayOrder: 0, required: true, active: true, productName: null,
  }
  const newParameter = { ...parameter, action: 'create', id: id(), code: 'ph', label: 'pH', unit: '', displayOrder: 3 }
  const change = async (connection, request) => {
    const result = await connection.rpc('apply_plant_parameter_config', { request })
    assert.ok(!result.error, 'Error de RPC de catálogo: ' + (result.error?.code ?? ''))
    return result.data
  }
  const read = async (connection, rpc = 'read_plant_parameter_config') => {
    const result = await connection.rpc(rpc, { organization: c.org, plant: c.plant })
    assert.ok(!result.error, 'No se pudo consultar configuración autorizada.')
    return result.data
  }
  const grant = (account, allowed, active = true) => query(`with changed as (
    update public.organization_members set can_manage_parameters=${allowed}, active=${active}
    where organization_id='${c.org}' and user_id='${account.user}' returning 1) select to_jsonb(count(*)) from changed`)
  const originalCatalog = await read(manager)
  assert.equal(originalCatalog.version, 1)
  assert.equal(originalCatalog.canManage, false)
  assert.deepEqual(await read(userB), { status: 'forbidden' })
  const order = config(1, [{ ...parameter, displayOrder: 7 }])
  assert.deepEqual(await change(manager, order), { status: 'forbidden' })
  assert.ok([401, 403].includes((await client().rpc('apply_plant_parameter_config', { request: order })).status))
  assert.equal((await manager.from('organization_members').update({ can_manage_parameters: true }).eq('user_id', c.user)).status, 403)
  assert.equal((await manager.from('plant_parameters').update({ label: 'No autorizado' }).eq('id', c.parameter)).status, 403)
  assert.equal((await manager.from('plant_parameters').delete().eq('id', c.parameter)).status, 403)
  assert.equal((await manager.from('plant_parameters').insert({ id: id() })).status, 403)
  grant(c, true)
  grant(d, true)
  assert.deepEqual(await change(userB, order), { status: 'forbidden' })
  assert.deepEqual(await change(manager, { ...order, plantId: b.plant }), { status: 'forbidden' })
  assert.deepEqual(await change(manager, config(1, [{ ...parameter, code: 'otro' }])), { status: 'validation_error', code: 'invalid_request' })
  assert.deepEqual(await change(manager, config(1, [{ ...parameter, action: 'delete' }])), { status: 'validation_error', code: 'invalid_request' })
  assert.deepEqual(await change(manager, config(1, [{ ...newParameter, code: 'flow' }])), { status: 'validation_error', code: 'invalid_request' })
  assert.deepEqual(await change(manager, config(1, [newParameter, { ...parameter, id: c.otherParameter }])),
    { status: 'validation_error', code: 'invalid_request' })
  assert.deepEqual(await change(manager, config(1, [null])), { status: 'validation_error', code: 'invalid_request' })
  assert.deepEqual(await change(manager, config(1, [
    { ...newParameter, id: '00000000-0000-4000-8000-000000000000' },
    { ...newParameter, id: c.parameter, code: 'collision' },
  ])), { status: 'validation_error', code: 'invalid_request' })
  assert.deepEqual((await read(manager)).parameters, originalCatalog.parameters)

  const historic = creation(c)
  await verify(manager, historic, 'applied')
  const beforeCatalogChange = facts(c)
  const ordered = await change(manager, order)
  assert.deepEqual(ordered, { status: 'applied', requestId: order.requestId, version: 2, changed: true })
  assert.deepEqual(await change(manager, order), { ...ordered, status: 'already_applied' })
  assert.deepEqual(await change(peer, order), { status: 'forbidden' })
  assert.deepEqual(await change(manager, { ...order, reason: 'Otro motivo' }),
    { status: 'validation_error', code: 'request_id_reused' })
  const unchanged = config(2, order.changes)
  assert.deepEqual(await change(manager, unchanged), { status: 'applied', requestId: unchanged.requestId, version: 2, changed: false })
  assert.equal((await read(manager)).parameters.find(item => item.id === c.parameter).version, 1)

  const unitChange = config(2, [{ ...parameter, displayOrder: 7, unit: 'm³/h', label: 'Caudal revisado' }])
  assert.equal((await change(manager, unitChange)).version, 3)
  assert.deepEqual(facts(c), beforeCatalogChange, 'Modificar el catálogo debe conservar exactamente las operaciones anteriores.')
  await verify(manager, creation(c), 'configuration_conflict', 'unverified_parameter_version')
  assert.deepEqual(facts(c), beforeCatalogChange)
  await verify(manager, correction(historic, 1), 'applied')
  const historical = facts(c)
  assert.equal(historical.measurements.find(item => item.id === historic.measurements[0].id).unit, 'L/s')
  assert.equal(historical.measurements.find(item => item.id === historic.measurements[0].id).parameter_version, 1)

  const currentParameter = { ...unitChange.changes[0], required: false, active: false }
  assert.equal((await change(manager, config(3, [currentParameter]))).version, 4)
  await verify(manager, creation(c, [flow(c.parameter, { unit: 'm³/h', parameterVersion: 2, parameterLabel: 'Caudal revisado' })]),
    'configuration_conflict', 'unverified_parameter_version')
  assert.equal((await change(manager, config(4, [newParameter]))).version, 5)
  await verify(manager, creation(c, []), 'validation_error', 'required_measurement_missing')
  await verify(manager, correction(historic, 2, { measurements: [] }), 'validation_error', 'required_measurement_missing')
  assert.deepEqual(facts(c), historical)
  await verify(manager, correction(historic, 2), 'applied')
  assert.deepEqual(facts(c).logs.find(item => item.id === historic.entityId).original_required_parameter_ids, [c.parameter])
  assert.equal(facts(c).measurements.find(item => item.id === historic.measurements[0].id).unit, 'L/s')

  const racing = [config(5, [{ ...newParameter, action: 'update', displayOrder: 8 }]),
    config(5, [{ ...newParameter, action: 'update', displayOrder: 9 }])]
  const lock = beginLock(dbEnvironment, `do $lock$ begin perform 1 from public.plants where id='${c.plant}' for update; end $lock$;`)
  let together
  try {
    const blocker = await lock.ready
    const work = creation(c, [flow(newParameter.id, { parameterCode: 'ph', parameterLabel: 'pH', unit: '' })])
    together = Promise.all([change(manager, racing[0]), change(peer, racing[1]), apply(manager, work)])
    void together.catch(() => {})
    let waiting = false
    for (let attempt = 0; attempt < 60 && !waiting; attempt++) {
      waiting = query(`with recursive waits(pid) as (
        select ${blocker}::integer union
        select a.pid from pg_stat_activity a join waits w on w.pid = any(pg_blocking_pids(a.pid))
      ) select to_jsonb(count(*) >= 4) from waits`)
      if (!waiting) await delay(70)
    }
    assert.ok(waiting, 'El catálogo y la operación deben esperar el mismo bloqueo de planta.')
    assert.equal((await read(manager)).version, 5)
  } finally { await lock.finish(true) }
  const result = await together
  assert.deepEqual(result.slice(0, 2).map(item => item.status).sort(), ['applied', 'conflict'])
  assert.equal(result[2].status, 'applied')
  const history = await read(manager, 'read_plant_parameter_revisions')
  assert.deepEqual(history.revisions.map(item => item.version), [2, 3, 4, 5, 6])
  assert.equal(history.revisions[0].actorId, c.user)
  assert.equal(history.revisions[0].reason, order.reason)
  assert.deepEqual(history.revisions[0].before, originalCatalog.parameters)
  assert.deepEqual(history.revisions.at(-1).after, (await read(manager)).parameters)
  assert.equal(history.revisions.some(item => item.requestId === unchanged.requestId), false)
  assert.equal(query(`select to_jsonb(not has_table_privilege('xie_parameter_writer',
    'xie_sync.parameter_config_requests', 'UPDATE,DELETE'))`), true)
  grant(c, false)
  assert.deepEqual(await change(manager, order), { status: 'forbidden' })
  grant(c, true, false)
  assert.deepEqual(await change(manager, order), { status: 'forbidden' })
  assert.deepEqual(await read(manager, 'read_plant_parameter_revisions'), { status: 'forbidden' })
  grant(c, false)
  grant(d, false)
  console.log('Configuración PTAP: pasaron versionado, concurrencia con operación, reintentos y rechazos sin escrituras parciales.')

  console.log('Retiro de operaciones: exclusión por UUID y recibos')
  const delayed = creation(b)
  const fenceRace = creation(b)
  const resolve = async (connection, request) => {
    const result = await connection.rpc('resolve_or_retire_operation_log', { request })
    assert.ok(!result.error, 'El RPC de retiro devolvió un error no estructurado.')
    return result.data
  }
  const retired = await resolve(userB, delayed)
  assert.equal(retired.status, 'retired')
  assert.deepEqual(await apply(userB, delayed), retired)
  assert.deepEqual(await resolve(userB, delayed), retired)
  assert.equal((await resolve(userA, delayed)).status, 'forbidden')
  assert.equal((await resolve(userB, { ...delayed, reason: 'Otra intención' })).code, 'operation_id_reused')
  assert.equal((await userB.rpc('read_manageable_plant_configuration', { organization: b.org, plant: b.plant })).data?.canManage, false)
  assert.equal((await userA.rpc('read_manageable_plant_configuration', { organization: b.org, plant: b.plant })).data?.status, 'forbidden')
  const [applied, resolved] = await Promise.all([apply(userB, fenceRace), resolve(userB, fenceRace)])
  if (applied.status === 'retired') assert.deepEqual(applied, resolved)
  else {
    assert.equal(applied.status, 'applied')
    assert.deepEqual(resolved, { ...applied, status: 'already_applied' })
  }
  const fenceFacts = facts(b)
  assert.ok(!fenceFacts.logs?.some(item => item.id === delayed.entityId))
  assert.ok(!fenceFacts.receipts?.some(item => item.operation_id === delayed.operationId))

  console.log('Documentos: cuota concurrente y aislamiento')
  const documentary = async (connection, organization, action, request = {}) => {
    const result = await connection.rpc('manage_organization_document', { organization, action, request })
    assert.ok(!result.error, 'El RPC documental devolvió un error de transporte.')
    return result.data
  }
  // Fill the count budget with archived fixtures; only one new transaction may claim the last slot.
  query(`with fixtures as (insert into xie_docs.documents
    select '${b.org}',gen_random_uuid(),'{"archived":true}'::jsonb,1,sha256('fixture'::bytea)
    from generate_series(1,99) returning 1) select to_jsonb(count(*)) from fixtures`)
  const documentRequest = () => ({
    id: id(), name: 'ficticio.pdf', mime: 'application/pdf', content: Buffer.from('%PDF-1.4\nEjemplo ficticio').toString('base64'),
    fields: { title: 'Prueba de cuota', description: '', category: 'interna', aqueductId: b.aqueduct, plantId: b.plant,
      documentDate: null, expiresOn: null, archived: false },
  })
  const requests = [documentRequest(), documentRequest()]
  const loads = await Promise.all(requests.map(request => documentary(userB, b.org, 'create', request)))
  assert.deepEqual(loads.map(item => item.status).sort(), ['quota', 'saved'])
  const winner = loads.findIndex(item => item.status === 'saved')
  assert.deepEqual(await documentary(userB, b.org, 'create', requests[winner]), loads[winner])
  assert.deepEqual(await documentary(userA, b.org, 'download', { id: requests[winner].id }), { status: 'forbidden' })
  assert.deepEqual(await documentary(userA, b.org, 'list'), { status: 'forbidden' })
  const ownCatalog = await documentary(userA, a.org, 'list')
  assert.equal(ownCatalog.status, 'listed')
  assert.ok(ownCatalog.documents.every(item => item.organizationId === a.org && item.id !== requests[winner].id))
  const originalDocument = requests[winner]
  const revision = { id: originalDocument.id, expectedVersion: 1, fields: { ...originalDocument.fields, archived: true } }
  assert.deepEqual(await documentary(userA, b.org, 'update', revision), { status: 'forbidden' })
  const ownScopeRevision = { ...revision, fields: { ...revision.fields, aqueductId: a.aqueduct, plantId: a.plant } }
  assert.deepEqual(await documentary(userA, a.org, 'update', ownScopeRevision), { status: 'not_found' })
  const foreignRelationship = documentRequest()
  foreignRelationship.fields.aqueductId = a.aqueduct
  foreignRelationship.fields.plantId = a.plant
  assert.deepEqual(await documentary(userB, b.org, 'create', foreignRelationship), { status: 'invalid' })
  const edits = await Promise.all(['Primera edición', 'Segunda edición'].map(title =>
    documentary(userB, b.org, 'update', { ...revision, fields: { ...revision.fields, title } })))
  assert.deepEqual(edits.map(item => item.status).sort(), ['conflict', 'saved'])
  const archived = edits.find(item => item.status === 'saved').document
  assert.equal(archived.archived, true)
  assert.equal(archived.version, 2)
  const restored = await documentary(userB, b.org, 'update', { ...revision, expectedVersion: 2, fields: originalDocument.fields })
  assert.equal(restored.status, 'saved')
  assert.equal(restored.document.archived, false)
  assert.equal(restored.document.sha256, archived.sha256)
  // An organization with 15 full-sized fixtures must reject even one extra byte.
  query(`with fixtures as (insert into xie_docs.documents
    select '${d.org}',gen_random_uuid(),'{"archived":true}'::jsonb,2097152,sha256('fixture'::bytea)
    from generate_series(1,15) returning 1) select to_jsonb(count(*)) from fixtures`)
  const full = documentRequest()
  full.fields.aqueductId = null
  full.fields.plantId = null
  const ownerD = d.org === c.org ? manager : peer
  assert.deepEqual(await documentary(ownerD, d.org, 'create', full), { status: 'quota' })

  console.log('Obligaciones: idempotencia, versiones concurrentes y alcance')
  const calendar = async (connection, organization, action, request = {}) => {
    const result = await connection.rpc('manage_organization_activity', { organization, action, request })
    assert.ok(!result.error, 'El RPC de actividades devolvió un error de transporte.')
    return result.data
  }
  const eventId = id()
  const activity = { id: eventId, requestId: eventId, expectedVersion: 0,
    fields: { title: 'Actividad ficticia', description: '', responsible: '', dueDate: '2028-02-29',
      category: 'interna', aqueductId: b.aqueduct, plantId: b.plant, documentId: originalDocument.id, state: 'pending' } }
  const acceptedActivity = await calendar(userB, b.org, 'save', activity)
  assert.equal(acceptedActivity.status, 'saved')
  assert.deepEqual(await calendar(userB, b.org, 'save', activity), acceptedActivity)
  assert.deepEqual(await calendar(userA, b.org, 'list'), { status: 'forbidden' })
  assert.deepEqual(await calendar(userA, b.org, 'save', activity), { status: 'forbidden' })
  const own = await calendar(userA, a.org, 'list')
  assert.ok(own.activities.every(item => item.organizationId === a.org && item.id !== eventId))
  const otherId = id()
  assert.deepEqual(await calendar(userA, a.org, 'save', { ...activity, id: otherId, requestId: otherId,
    fields: { ...activity.fields, aqueductId: a.aqueduct, plantId: a.plant } }), { status: 'invalid' })
  const updates = await Promise.all(['completed', 'archived'].map(state => calendar(userB, b.org, 'save', {
    ...activity, requestId: id(), expectedVersion: 1, fields: { ...activity.fields, state },
  })))
  assert.deepEqual(updates.map(result => result.status).sort(), ['conflict', 'saved'])
  assert.equal(updates.find(result => result.status === 'saved').activity.plantId, b.plant)
}
