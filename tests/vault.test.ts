// @vitest-environment node
import Dexie from 'dexie'
import { IDBObjectStore } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import { blockVault, localVaults, provision, scopeKey, unlock, type Catalog, type VaultScope } from '../src/infrastructure/vault'
import { parameterSignature, preparePendingOperation, saveLog } from '../src/infrastructure/repository'
import type { LogInput } from '../src/domain/validation'
import { parsePage, parsePush } from '../src/domain/change-protocol'
import { cursorKey, pendingByVersion, preserveReview, reconcilePage, storeAcknowledgement } from '../src/infrastructure/sync-reconciliation'
import { retryDelay } from '../src/infrastructure/sync-coordinator'
import { checkReapply, resolveConflict, resolutionInput } from '../src/infrastructure/conflict-resolution'
import type { SyncTransport } from '../src/infrastructure/sync-transport'
import type { JournalSnapshot } from '../src/domain/change-protocol'
import { recoverConfiguration, recoveryKey } from '../src/infrastructure/configuration-recovery'
import { configurationRequestKey, savePlantConfiguration } from '../src/infrastructure/plant-configuration-writer'
import type { PlantConfigurationRequest } from '../src/domain/plant-configuration'
import { documentCopyKey, readPendingDocument, releaseDocumentCopy, rememberDocumentCreation, storeDocumentCatalog, storeDocumentCopy } from '../src/infrastructure/documents'
import { readCalendar, stageActivity, updateCalendar } from '../src/infrastructure/obligations'
import type { ActivityRequest } from '../src/domain/obligations'

const passphrase = 'Frase de pruebas, larga y ficticia'

test('retiene la intención administrativa y el catálogo después de un error y reapertura', async () => {
  const { scope, catalog } = fixture()
  const vault = await provision(scope, catalog, passphrase, 7, 10)
  const id = crypto.randomUUID()
  const draft: ActivityRequest = { id, requestId: id, expectedVersion: 0,
    fields: { title: 'Actividad ficticia', category: 'interna', description: '', responsible: '',
      dueDate: '2026-12-31', plantId: null, aqueductId: null, documentId: null, state: 'pending' } }
  const time = '2026-12-06T23:00:00Z'
  const accepted = { ...draft.fields, id, organizationId: scope.organizationId, createdBy: scope.userId,
    version: 1, createdAt: time, updatedAt: time, completedAt: null }
  await updateCalendar(vault, current => ({ ...current, activities: [accepted], updatedAt: time }))
  const uncertain = { ...draft, requestId: crypto.randomUUID(), expectedVersion: 1 }
  await stageActivity(vault, uncertain)
  await expect(stageActivity(vault, { ...uncertain, requestId: crypto.randomUUID() })).rejects.toThrow(/solicitud pendiente/)
  await expect(updateCalendar(vault, current => ({ ...current,
    activities: [{ ...accepted, description: 'x'.repeat(1024 * 1024) }], pending: undefined,
  }))).rejects.toThrow(/límite local/)
  vault.close()
  const reopened = await unlock(scope, passphrase)
  try {
    expect(await readCalendar(reopened.database)).toEqual({ activities: [accepted], updatedAt: time,
      pending: { request: uncertain, conflict: false } })
  } finally { reopened.close() }
})

test('conserva archivos y pendientes cifrados y revierte una escritura documental sin cuota', async () => {
  const { scope, catalog } = fixture()
  const vault = await provision(scope, catalog, passphrase, 7, 10)
  const id = crypto.randomUUID()
  const request = { id, name: 'ficticio.pdf', mime: 'application/pdf', content: 'A'.repeat(2796204),
    fields: { title: 'Ejemplo', description: '', category: 'interna' as const, archived: false,
      aqueductId: null, plantId: null, documentDate: null, expiresOn: null } }
  await rememberDocumentCreation(vault, request)
  await storeDocumentCopy(vault, id, 'YWJj')
  await expect(storeDocumentCopy(vault, crypto.randomUUID(), 'A'.repeat(350000))).rejects.toThrow('límite local')
  const put = IDBObjectStore.prototype.put
  const failure = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
    if (this.name === 'vaults') throw new DOMException('Cuota ficticia', 'QuotaExceededError')
    return put.call(this, value, key)
  })
  try {
    await expect(storeDocumentCatalog(vault, [], id)).rejects.toThrow(/espacio suficiente/)
    await expect(releaseDocumentCopy(vault, id)).rejects.toThrow(/espacio suficiente/)
    expect((await vault.database.metadata.get(documentCopyKey(id)))?.value).toBe('YWJj')
  } finally { failure.mockRestore() }
  expect(await readPendingDocument(vault.database)).toEqual(request)
  vault.close()
  const reopened = await unlock(scope, passphrase)
  try {
    expect((await reopened.database.metadata.get(documentCopyKey(id)))?.value).toBe('YWJj')
    expect(await readPendingDocument(reopened.database)).toEqual(request)
    await releaseDocumentCopy(reopened, id)
    expect(await reopened.database.metadata.get(documentCopyKey(id))).toBeUndefined()
    expect(await readPendingDocument(reopened.database)).toEqual(request)
  } finally { reopened.close() }
})

test('reintenta una edición con la misma solicitud durable tras perder la respuesta', async () => {
  const { scope, catalog, parameterId } = fixture()
  const vault = await provision(scope, catalog, passphrase, 7, 10)
  const plantId = catalog.plants[0].id
  const request: PlantConfigurationRequest = {
    protocolVersion: 1, organizationId: scope.organizationId, plantId, requestId: crypto.randomUUID(), expectedVersion: 1,
    reason: 'Ajuste ficticio', changes: [{ action: 'update', id: parameterId, code: 'flow', label: 'Caudal revisado',
      active: true, required: false, unit: 'L/s', displayOrder: 0, productName: null }],
  }
  let version = 1
  let permitted = false
  const applyConfiguration = vi.fn<SyncTransport['applyConfiguration']>().mockImplementationOnce(async () => {
    version = 2
    throw new Error('Respuesta perdida')
  }).mockResolvedValueOnce({ status: 'already_applied', requestId: request.requestId, version: 2, changed: true })
  const connect = async (): Promise<SyncTransport> => ({
    membership: vi.fn(), documents: vi.fn(), activities: vi.fn(), configurationHistory: vi.fn(), originalRequirements: vi.fn(),
    resolveOrRetire: vi.fn(), push: vi.fn(), pull: vi.fn(), recoverReceipt: vi.fn(), applyConfiguration,
    configurationForEditing: async () => ({ status: 'ok', plantId, organizationId: scope.organizationId,
      version, canManage: permitted, parameters: [] }),
    catalog: async () => ({ ...catalog, plants: [{ ...catalog.plants[0], parameterConfigVersion: version }] }),
  })
  vi.stubGlobal('navigator', { onLine: true,
    locks: { request: (_name: string, _options: unknown, callback: () => Promise<void>) => callback() } })
  const signal = new AbortController().signal
  const key = configurationRequestKey(plantId)
  try {
    await expect(savePlantConfiguration(vault, plantId, request, signal, connect)).rejects.toThrow('no autoriza')
    expect(await vault.database.metadata.get(key)).toBeUndefined()
    permitted = true
    await expect(savePlantConfiguration(vault, plantId, request, signal, connect)).rejects.toThrow('Respuesta perdida')
    expect(JSON.parse((await vault.database.metadata.get(key))!.value)).toEqual(request)
    vault.close()
    const reopened = await unlock(scope, passphrase)
    try {
      await expect(savePlantConfiguration(reopened, plantId, { ...request, requestId: crypto.randomUUID() }, signal, connect))
        .rejects.toThrow('solicitud pendiente')
      await savePlantConfiguration(reopened, plantId, undefined, signal, connect)
      expect(applyConfiguration.mock.calls).toEqual([[request], [request]])
      expect(await reopened.database.metadata.get(key)).toBeUndefined()
      expect(await reopened.database.plants.get(plantId)).toMatchObject({ parameterConfigVersion: 2 })
    } finally { reopened.close() }
  } finally {
    vault.close()
    vi.unstubAllGlobals()
  }
})

test('reanuda una creación retirada y archiva su cadena tras reabrir la bóveda', async () => {
  const { scope, catalog, input, parameterId } = fixture()
  const original = await provision(scope, catalog, passphrase, 7, 10)
  const db = original.database
  const log = await original.commit(() => saveLog(db, input, { actorId: scope.userId }))
  await original.commit(() => saveLog(db, input, { actorId: scope.userId,
    correction: { id: log.id, expectedVersion: 1, reason: 'Ajuste ficticio' } }))
  const operations = await pendingByVersion(db, log.id)
  const revisions = await db.logRevisions.where('logId').equals(log.id).toArray()
  await original.commit(async () => {
    await db.drafts.put({ id: 'correction:' + log.id, input, parameterSignature: '', reason: 'Borrador ficticio' })
    await preserveReview(db, operations, 'configuration_conflict')
  })
  catalog.plants[0].parameterConfigVersion = 2
  catalog.parameters[0] = { ...catalog.parameters[0], unit: 'm³/h', version: 2 }
  const decision = { entityId: log.id, detectedAt: (await db.syncConflicts.get(log.id))!.detectedAt,
    catalogVersion: 2, signature: parameterSignature(catalog.parameters), reason: 'Nueva lectura ficticia',
    input: { ...input, readings: { [parameterId]: { value: '1,25' } } } }
  const retired = new Set<string>()
  let interrupt = true
  const connect = async (): Promise<SyncTransport> => ({
    membership: vi.fn(), documents: vi.fn(), activities: vi.fn(), catalog: async () => catalog, configurationHistory: vi.fn(), originalRequirements: vi.fn(),
    configurationForEditing: vi.fn(), applyConfiguration: vi.fn(),
    push: vi.fn(), recoverReceipt: vi.fn(),
    pull: async after => ({ status: 'ok', organizationId: scope.organizationId, nextCursor: after, hasMore: false, changes: [] }),
    resolveOrRetire: async request => {
      retired.add(request.operationId)
      if (interrupt) throw new Error('Respuesta perdida')
      return { status: 'retired', operationId: request.operationId, entityId: request.entityId,
        revisionId: request.revisionId, retiredAt: '2026-12-05T12:00:00Z' }
    },
  })
  vi.stubGlobal('navigator', { onLine: true,
    locks: { request: (_name: string, _options: unknown, callback: () => Promise<void>) => callback() } })
  const signal = new AbortController().signal
  try {
    await expect(recoverConfiguration(original, decision, signal, connect)).rejects.toThrow('Respuesta perdida')
    expect(await db.metadata.get(recoveryKey(log.id))).toBeDefined()
    expect(await pendingByVersion(db, log.id)).toEqual(operations)
    original.close()
    interrupt = false
    const reopened = await unlock(scope, passphrase)
    try {
      catalog.plants[0].parameterConfigVersion = 3
      await expect(recoverConfiguration(reopened, decision, signal, connect)).rejects.toThrow('Cambió el catálogo')
      expect(await pendingByVersion(reopened.database, log.id)).toEqual(operations)
      await recoverConfiguration(reopened, { ...decision, catalogVersion: 3 }, signal, connect)
      expect(retired).toEqual(new Set(operations.map(item => item.operationId)))
      const [replacement] = await pendingByVersion(reopened.database, log.id)
      expect(replacement).toMatchObject({ entityId: log.id, baseVersion: 0, targetVersion: 1,
        payload: { measurements: [{ unit: 'm³/h', value: 1.25 }] } })
      expect(retired.has(replacement.operationId)).toBe(false)
      const [archive] = await reopened.database.syncConflictArchive.toArray()
      expect(archive.operations).toEqual(operations)
      expect(archive.conflict.revisions).toEqual(revisions)
      expect(archive.draft?.reason).toBe('Borrador ficticio')
      expect(await reopened.database.metadata.get(recoveryKey(log.id))).toBeUndefined()
    } finally { reopened.close() }
  } finally {
    original.close()
    vi.unstubAllGlobals()
  }
})

test.each(['server', 'reapply', 'manual'] as const)('resuelve %s y conserva el archivo tras reabrir', async strategy => {
  const { scope, catalog, input, parameterId } = fixture()
  const vault = await provision(scope, catalog, passphrase, 7, 10)
  const db = vault.database
  const log = await vault.commit(() => saveLog(db, input, { actorId: scope.userId }))
  const local = (await pendingByVersion(db, log.id))[0]
  const [parameter] = catalog.parameters
  expect(() => checkReapply(local.payload, [parameter])).not.toThrow()
  expect(() => checkReapply(local.payload, [{ ...parameter, unit: 'm³/h' }])).toThrow(/configuración cambió/)
  const { seeded: _, ...serverLog } = log
  expect(_).toBe(false)
  const remote: JournalSnapshot = { log: { ...serverLog, version: 2, notes: 'Servidor' },
    measurements: local.payload.measurements.map(reading => ({
      id: reading.id, parameterId, parameterCode: reading.parameterCode, parameterLabel: reading.parameterLabel,
      parameterVersion: reading.parameterVersion, unit: reading.unit, value: 12, productName: null, samplingPoint: null,
    })),
  }
  await vault.commit(async () => {
    await preserveReview(db, [local], 'divergence', remote)
    await db.syncRecords.put({ entityId: log.id, confirmedVersion: 0, remote })
    await db.drafts.put({ id: 'correction:' + log.id, input, reason: 'Borrador ficticio', parameterSignature: '' })
  })
  const review = (await db.syncConflicts.get(log.id))!
  const immutable = await preparePendingOperation(vault, local.operationId)
  const recoverReceipt = vi.fn<SyncTransport['recoverReceipt']>().mockResolvedValue(strategy === 'server' ? {
    status: 'already_applied', operationId: immutable.operationId, entityId: log.id, serverVersion: 1,
    revisionId: immutable.revisionId, appliedAt: log.createdAt,
  } : undefined)
  const connect = async (): Promise<SyncTransport> => ({
    membership: async () => {}, documents: vi.fn(), activities: vi.fn(), catalog: async () => catalog, configurationHistory: vi.fn(), originalRequirements: vi.fn(),
    push: vi.fn(), recoverReceipt, resolveOrRetire: vi.fn(), configurationForEditing: vi.fn(), applyConfiguration: vi.fn(),
    pull: async after => ({ status: 'ok', organizationId: scope.organizationId, nextCursor: after, hasMore: false, changes: [] }),
  })
  const signal = new AbortController().signal
  const decision = { entityId: log.id, detectedAt: review.detectedAt, expectedVersion: 2,
    strategy, reason: 'Decisión ficticia', input: { ...resolutionInput(local.payload), notes: 'Manual' },
    expectedParameterSignature: parameterSignature(catalog.parameters) }
  vi.stubGlobal('navigator', { onLine: true,
    locks: { request: (_name: string, _options: unknown, callback: () => Promise<void>) => callback() },
  })
  try {
    await expect(resolveConflict(vault, { ...decision, expectedVersion: 1 }, signal, connect)).rejects.toThrow(/cambió/)
    expect(recoverReceipt).not.toHaveBeenCalled()
    await expect(resolveConflict(vault, decision, signal, async () => { throw new Error('Acceso rechazado') }))
      .rejects.toThrow('Acceso rechazado')
    if (strategy === 'manual') {
      await expect(resolveConflict(vault, { ...decision, input: { ...input, responsibleName: '' } }, signal, connect))
        .rejects.toThrow(/Responsable/)
      expect(await db.syncConflicts.count()).toBe(1)
      expect(await db.outbox.count()).toBe(1)
      expect(await db.syncConflictArchive.count()).toBe(0)
    }
    if (strategy === 'server') {
      const put = IDBObjectStore.prototype.put
      const deny = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
        if (this.name === 'vaults') throw new DOMException('Cuota ficticia', 'QuotaExceededError')
        return put.call(this, value, key)
      })
      try {
        await expect(resolveConflict(vault, decision, signal, connect)).rejects.toThrow(/espacio suficiente/)
        expect(await db.syncConflicts.count()).toBe(1)
        expect(await db.outbox.count()).toBe(1)
        expect(await db.drafts.count()).toBe(1)
        expect(await db.syncReceipts.count()).toBe(0)
        expect(await db.syncConflictArchive.count()).toBe(0)
      } finally { deny.mockRestore() }
    }
    await resolveConflict(vault, decision, signal, connect)
    expect(recoverReceipt).toHaveBeenLastCalledWith(immutable)
  } finally {
    vi.unstubAllGlobals()
    vault.close()
  }
  const inspect = new Dexie('xie-protected')
  await inspect.open()
  const envelope = await inspect.table('vaults').get(scopeKey(scope))
  expect(inspect.tables.map(table => table.name)).toEqual(['vaults'])
  expect(JSON.stringify(envelope)).not.toContain('Decisión ficticia')
  expect(new TextDecoder().decode(envelope.ciphertext)).not.toContain('Borrador ficticio')
  inspect.close()
  const reopened = await unlock(scope, passphrase)
  try {
    const [archived] = await reopened.database.syncConflictArchive.toArray()
    expect(archived).toMatchObject({ strategy, operations: [JSON.parse(JSON.stringify(local))], draft: { reason: 'Borrador ficticio' },
      supersededIds: strategy === 'server' ? [] : [immutable.operationId] })
    expect(await reopened.database.syncReceipts.count()).toBe(strategy === 'server' ? 1 : 0)
    expect(await reopened.database.syncConflicts.count()).toBe(0)
    expect(await reopened.database.logRevisions.get(immutable.revisionId)).toBeUndefined()
    const operations = await pendingByVersion(reopened.database, log.id)
    if (strategy === 'server') expect(operations).toEqual([])
    else expect(operations).toEqual([expect.objectContaining({ baseVersion: 2, targetVersion: 3,
      operationId: archived.newOperationId, payload: expect.objectContaining({
        log: expect.objectContaining({ notes: strategy === 'manual' ? 'Manual' : input.notes }),
        measurements: [expect.objectContaining({ value: 0, unit: 'L/s' })],
      }),
    })])
    if (strategy === 'reapply') {
      const nextSnapshot = { ...remote, log: { ...remote.log, version: 3, notes: 'Otro dispositivo' } }
      const revisionId = crypto.randomUUID()
      const page = parsePage({
        status: 'ok', organizationId: scope.organizationId, nextCursor: '1', hasMore: false,
        changes: [{
          position: '1', entityId: log.id, version: 3, kind: 'update',
          operationId: crypto.randomUUID(), revisionId, appliedAt: log.updatedAt, snapshot: nextSnapshot,
          revisions: [{ id: revisionId, version: 3, snapshot: nextSnapshot, changedAt: log.updatedAt,
            changedBy: crypto.randomUUID(), reason: 'Nueva corrección ficticia' }],
        }],
      }, scope.organizationId, '0', 6)
      if (page.status !== 'ok') throw new Error('Página ficticia inválida')
      await reopened.commit(() => reconcilePage(reopened.database, '0', page))
      expect(await reopened.database.syncConflicts.get(log.id)).toMatchObject({
        pendingIds: [archived.newOperationId], remoteVersion: 3,
      })
      expect(await reopened.database.syncConflictArchive.count()).toBe(1)
    }
  } finally { reopened.close() }
}, 30000)

function fixture(userId: string = crypto.randomUUID()) {
  const organizationId = crypto.randomUUID()
  const aqueductId = crypto.randomUUID()
  const plantId = crypto.randomUUID()
  const parameterId = crypto.randomUUID()
  const scope: VaultScope = { userId, organizationId }
  const catalog: Catalog = {
    organization: { id: organizationId, name: 'Organización ficticia', isDemo: false },
    aqueducts: [{ id: aqueductId, name: 'Acueducto ficticio', organizationId, location: '' }],
    plants: [{ id: plantId, name: 'PTAP ficticia', aqueductId }],
    parameters: [{ id: parameterId, plantId, code: 'flow', label: 'Caudal', unit: 'L/s',
      required: true, active: true, displayOrder: 0, version: 1 }],
    verifiedAt: Date.now(),
  }
  const input: LogInput = {
    organizationId, aqueductId, plantId, date: '2026-06-03', time: '09:30',
    responsibleName: 'Operador declarado ficticio', notes: 'Observación cifrada ficticia',
    maintenanceDescription: '', readings: { [parameterId]: { value: '0' } },
  }
  return { scope, catalog, input, parameterId }
}

test('una configuración incompatible preserva todas las correcciones dependientes y permite otro registro', async () => {
  const { scope, catalog, input } = fixture()
  const workspace = await provision(scope, catalog, passphrase, 7, 10)
  const db = workspace.database
  const first = await workspace.commit(() => saveLog(db, input, { actorId: scope.userId }))
  const independent = await workspace.commit(() => saveLog(db, input, { actorId: scope.userId }))
  for (const expectedVersion of [1, 2]) {
    await workspace.commit(() => saveLog(db, { ...input, notes: 'Cambio ' + expectedVersion }, {
      actorId: scope.userId, correction: { id: first.id, expectedVersion, reason: 'Verificación ficticia' },
    }))
  }
  const pending = await pendingByVersion(db, first.id)
  expect(pending.map(operation => operation.targetVersion)).toEqual([1, 2, 3])
  await workspace.commit(() => preserveReview(db, pending, 'configuration_conflict', undefined, 'unverified_parameter_version'))
  const review = await db.syncConflicts.get(first.id)
  expect(review?.pendingIds).toEqual(pending.map(operation => operation.operationId))
  expect(review?.revisions).toHaveLength(3)
  expect(review?.local.log.notes).toBe('Cambio 2')
  expect(await db.syncConflicts.get(independent.id)).toBeUndefined()
  workspace.close()
  const reopened = await unlock(scope, passphrase)
  expect((await reopened.database.syncConflicts.get(first.id))?.code).toBe('unverified_parameter_version')
  expect(await reopened.database.outbox.count()).toBe(4)
  reopened.close()
}, 30_000)

test('mide una confirmación de bóveda con 300 registros y 600 revisiones ficticias', async () => {
  const { scope, catalog, input } = fixture()
  const workspace = await provision(scope, catalog, passphrase, 7, 10)
  const now = new Date().toISOString()
  const logs = Array.from({ length: 300 }, () => ({
    id: crypto.randomUUID(), organizationId: scope.organizationId, aqueductId: input.aqueductId, plantId: input.plantId,
    recordedAt: now, createdAt: now, updatedAt: now, version: 2, seeded: false,
    responsibleName: input.responsibleName, notes: 'Observación ficticia '.repeat(12), maintenanceDescription: '',
  }))
  const measurements = logs.map(log => ({
    id: crypto.randomUUID(), logId: log.id, parameterId: catalog.parameters[0].id,
    parameterCode: 'flow', parameterLabel: 'Caudal', parameterVersion: 1, value: 1.75, unit: 'L/s',
  }))
  const revisions = logs.flatMap((log, index) => [1, 2].map(version => ({
    id: crypto.randomUUID(), logId: log.id, version, changedAt: now, changedBy: scope.userId,
    reason: 'Verificación ficticia', snapshot: { log: { ...log, version }, measurements: [measurements[index]] },
  })))
  await workspace.commit(async () => {
    await workspace.database.operationLogs.bulkAdd(logs)
    await workspace.database.measurements.bulkAdd(measurements)
    await workspace.database.logRevisions.bulkAdd(revisions)
  })
  const start = performance.now()
  await workspace.commit(() => workspace.database.metadata.put({ key: cursorKey, value: '300' }))
  const elapsed = Math.round(performance.now() - start)
  const inspection = new Dexie('xie-protected')
  await inspection.open()
  const row = await inspection.table('vaults').get(scopeKey(scope))
  console.log('Bóveda ficticia: 300 registros, 600 revisiones, ' + row.ciphertext.byteLength +
    ' bytes cifrados, confirmación integral en ' + elapsed + ' ms.')
  expect(row.ciphertext.byteLength).toBeGreaterThan(100000)
  expect(await workspace.database.logRevisions.count()).toBe(600)
  workspace.close()
  inspection.close()
}, 30_000)

test('cifra el agregado, conserva un borrador y construye la operación inmutable por versión', async () => {
  const { scope, catalog, input, parameterId } = fixture()
  const vault = await provision(scope, catalog, passphrase, 7, 10)
  const inspect = new Dexie('xie-protected')
  await inspect.open()
  const persisted = inspect.table('vaults')
  const key = scopeKey(scope)
  const before = await persisted.get(key)
  const record = await vault.commit(() => saveLog(vault.database, input, { actorId: scope.userId }))
  const first = (await vault.database.outbox.toArray())[0]
  const original = await preparePendingOperation(vault, first.operationId)
  expect(original.measurements[0]).toMatchObject({ value: 0, unit: 'L/s', parameterVersion: 1 })
  expect(original.record.responsibleName).toBe(input.responsibleName)
  expect((await vault.database.logRevisions.toArray())[0].changedBy).toBe(scope.userId)

  await vault.commit(() => saveLog(vault.database, { ...input, readings: { [parameterId]: { value: '1,25' } } }, {
    actorId: scope.userId, correction: { id: record.id, expectedVersion: 1, reason: 'Corrección ficticia' },
  }))
  await vault.commit(() => vault.database.drafts.put({ id: 'draft', input, reason: '', parameterSignature: '' }))
  const after = await persisted.get(key)
  expect(after.revision).toBe(before.revision + 3)
  expect(after.nonce).not.toEqual(before.nonce)
  expect(JSON.stringify(after)).not.toContain(input.notes)
  expect(new TextDecoder().decode(after.ciphertext)).not.toContain(input.notes)
  vault.close()
  await expect(unlock(scope, 'frase incorrecta larga')).rejects.toThrow(/incorrecta/)
  const reopened = await unlock(scope, passphrase)
  expect(await reopened.database.drafts.get('draft')).toMatchObject({ input })
  expect(await reopened.database.operationLogs.get(record.id)).toMatchObject({ version: 2 })
  expect(await preparePendingOperation(reopened, first.operationId)).toEqual(original)
  await expect(preparePendingOperation({ database: reopened.database, commit: async write => write() }, first.operationId))
    .rejects.toThrow(/inmutable/)
  await expect(preparePendingOperation({ ...reopened, scope: { ...scope, userId: crypto.randomUUID() }, commit: async write => write() }, first.operationId))
    .rejects.toThrow(/inmutable/)
  reopened.close()
  inspect.close()
}, 30_000)

test.each([1, 2])('abre formato %i con pendientes y borradores y lo migra en una escritura autenticada', async format => {
  const { scope, catalog, input } = fixture()
  const workspace = await provision(scope, catalog, passphrase, 7, 10)
  const entry = await workspace.commit(() => saveLog(workspace.database, input, { actorId: scope.userId }))
  await workspace.commit(() => workspace.database.drafts.put({ id: 'legacy-draft', input, reason: '', parameterSignature: '' }))
  workspace.close()
  const inspect = new Dexie('xie-protected')
  await inspect.open()
  const table = inspect.table('vaults')
  const stored = await table.get(scopeKey(scope))
  const encoder = new TextEncoder()
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: stored.salt },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const aad = (format: number) => encoder.encode(JSON.stringify(
    ['XIE', 'AES-GCM', 'PBKDF2-SHA-256', 600000, format, format, stored.id, stored.revision]))
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: stored.nonce, additionalData: aad(3) }, key, stored.ciphertext)
  const legacy = JSON.parse(new TextDecoder().decode(plain))
  legacy.schema = format
  delete legacy.rows.syncConflictArchive
  if (format === 1) for (const name of Object.keys(legacy.rows).filter(name => name.startsWith('sync'))) delete legacy.rows[name]
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  await table.put({ ...stored, format, nonce, ciphertext: await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: aad(format) }, key, encoder.encode(JSON.stringify(legacy))) })
  const migrated = await unlock(scope, passphrase)
  expect((await migrated.database.operationLogs.get(entry.id))?.version).toBe(1)
  expect(await migrated.database.measurements.count()).toBe(1)
  expect(await migrated.database.logRevisions.count()).toBe(1)
  expect(await migrated.database.outbox.count()).toBe(1)
  expect(await migrated.database.drafts.get('legacy-draft')).toBeDefined()
  expect(await migrated.database.syncReceipts.count()).toBe(0)
  await migrated.commit(() => migrated.database.metadata.put({ key: 'check', value: 'migrated' }))
  expect((await table.get(stored.id)).format).toBe(3)
  migrated.close()
  inspect.close()
}, 30_000)

test('valida el acuse y revierte página y cursor si falla la persistencia', async () => {
  const { scope, catalog, input } = fixture()
  const workspace = await provision(scope, catalog, passphrase, 7, 10)
  const database = workspace.database
  await workspace.commit(() => saveLog(database, input, { actorId: scope.userId }))
  const operation = (await database.outbox.toArray())[0]
  const request = await preparePendingOperation(workspace, operation.operationId)
  const stamp = new Date().toISOString()
  const raw = { status: 'applied', operationId: operation.operationId, entityId: operation.entityId,
    revisionId: request.revisionId, serverVersion: 1, appliedAt: stamp }
  expect(() => parsePush({ ...raw, revisionId: crypto.randomUUID() }, request)).toThrow(/protocolo/)
  const ack = parsePush(raw, request)
  if (ack.status !== 'applied') throw new Error('Acuse inválido')
  const snapshot = { log: { ...request.record, id: request.entityId, organizationId: scope.organizationId,
    aqueductId: request.aqueductId, plantId: request.plantId, version: 1, createdAt: stamp, updatedAt: stamp },
    measurements: request.measurements }
  const rawPage = { status: 'ok', organizationId: scope.organizationId, nextCursor: '1', hasMore: false,
    changes: [{ position: '1', entityId: request.entityId, version: 1, kind: 'create', operationId: request.operationId,
      revisionId: request.revisionId, appliedAt: stamp, snapshot, revisions: [
        { id: request.revisionId, version: 1, changedAt: stamp, changedBy: scope.userId, reason: request.reason, snapshot },
      ] }] }
  const page = parsePage(rawPage, scope.organizationId, '0', 6)
  if (page.status !== 'ok') throw new Error('Página inválida')
  expect(() => parsePage({ ...rawPage, nextCursor: '3' }, scope.organizationId, '0', 6)).toThrow(/protocolo/)
  const put = IDBObjectStore.prototype.put
  const fail = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
    if (this.name === 'vaults') throw new DOMException('Cuota ficticia', 'QuotaExceededError')
    return put.call(this, value, key)
  })
  try {
    await expect(workspace.commit(() => storeAcknowledgement(database, operation, ack))).rejects.toThrow()
    await expect(workspace.commit(() => reconcilePage(database, '0', page))).rejects.toThrow()
    expect(await database.outbox.count()).toBe(1)
    expect(await database.syncReceipts.count()).toBe(0)
    expect(await database.syncHistory.count()).toBe(0)
    expect(await database.metadata.get(cursorKey)).toBeUndefined()
  } finally { fail.mockRestore() }
  await workspace.commit(() => reconcilePage(database, '0', page))
  expect(await database.outbox.count()).toBe(1)
  await workspace.commit(() => storeAcknowledgement(database, operation, ack))
  workspace.close()
  const reopened = await unlock(scope, passphrase)
  expect(await reopened.database.outbox.count()).toBe(0)
  expect(await reopened.database.syncReceipts.count()).toBe(1)
  expect(await reopened.database.metadata.get(cursorKey)).toMatchObject({ value: '1' })
  expect(retryDelay(100, 1)).toBe(90000)
  reopened.close()
}, 30_000)

test('aislamiento, formato incompatible, manipulación y revocación preservan la bóveda', async () => {
  const a = fixture()
  const b = fixture(a.scope.userId)
  const c = fixture()
  const active = await provision(a.scope, a.catalog, passphrase, 1, 10)
  active.close()
  const other = await provision(b.scope, b.catalog, passphrase, 7, 10)
  expect(await other.database.organizations.get(a.scope.organizationId)).toBeUndefined()
  expect(await other.database.organizations.get(b.scope.organizationId)).toBeDefined()
  other.close()
  expect(await localVaults(a.scope.userId)).toHaveLength(2)
  await expect(unlock(c.scope, passphrase)).rejects.toThrow(/No existe/)

  const inspect = new Dexie('xie-protected')
  await inspect.open()
  const table = inspect.table('vaults')
  const row = await table.get(scopeKey(a.scope))
  await table.put({ ...row, ...c.scope, id: scopeKey(c.scope) })
  await expect(unlock(c.scope, passphrase)).rejects.toThrow(/cifrado/)
  await table.put({ ...row, format: 4 })
  await expect(unlock(a.scope, passphrase)).rejects.toThrow(/formato incompatible/)
  const tampered = new Uint8Array(row.ciphertext.slice(0))
  tampered[0] ^= 1
  await table.put({ ...row, ciphertext: tampered.buffer })
  await expect(unlock(a.scope, passphrase)).rejects.toThrow(/cifrado/)
  await table.put(row)
  const now = vi.spyOn(Date, 'now').mockReturnValue(a.catalog.verifiedAt + 86400001)
  try { await expect(unlock(a.scope, passphrase)).rejects.toThrow(/verificar el acceso/) }
  finally { now.mockRestore() }
  await blockVault(a.scope)
  await expect(unlock(a.scope, passphrase)).rejects.toThrow(/verificar el acceso/)
  expect((await table.get(row.id)).ciphertext).toEqual(row.ciphertext)
  inspect.close()
}, 30_000)

test('una escritura fallida o desactualizada no reemplaza el último agregado cifrado', async () => {
  const { scope, catalog, input } = fixture()
  const first = await provision(scope, catalog, passphrase, 7, 10)
  const stale = await unlock(scope, passphrase)
  const put = IDBObjectStore.prototype.put
  const deny = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
    if (this.name === 'vaults') throw new DOMException('Cuota ficticia', 'QuotaExceededError')
    return put.call(this, value, key)
  })
  try {
    await expect(first.commit(() => saveLog(first.database, input, { actorId: scope.userId }))).rejects.toThrow(/espacio suficiente/)
    expect(await first.database.operationLogs.count()).toBe(0)
    expect(await first.database.logRevisions.count()).toBe(0)
    expect(await first.database.outbox.count()).toBe(0)
  } finally { deny.mockRestore() }
  await first.commit(() => saveLog(first.database, input, { actorId: scope.userId }))
  await expect(stale.commit(() => saveLog(stale.database, input, { actorId: scope.userId }))).rejects.toThrow(/Otra pestaña/)
  expect(await stale.database.operationLogs.count()).toBe(0)
  first.close()
  stale.close()
  const reopened = await unlock(scope, passphrase)
  expect(await reopened.database.operationLogs.count()).toBe(1)
  expect(await reopened.database.measurements.count()).toBe(1)
  expect(await reopened.database.logRevisions.count()).toBe(1)
  expect(await reopened.database.outbox.count()).toBe(1)
  reopened.close()
}, 30_000)
