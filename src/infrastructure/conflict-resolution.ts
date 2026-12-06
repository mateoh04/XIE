import type { LogInput } from '../domain/validation'
import { localTime } from '../domain/time'
import type { Aggregate } from '../domain/models'
import { activeParameters, editableParameters, saveLog, preparePendingOperation } from './repository'
import { cursorKey, localAggregate, pendingByVersion, reconcilePage, storeAcknowledgement } from './sync-reconciliation'
import type { ConflictArchive, ResolutionStrategy, ReviewRecord } from './sync-state'
import { openSyncTransport, type SyncTransport } from './sync-transport'
import { scopeKey, type ActiveVault } from './vault'

export function resolutionInput(aggregate: Aggregate): LogInput {
  const { organizationId, aqueductId, plantId, recordedAt, responsibleName, notes, maintenanceDescription } = aggregate.log
  const [date, time] = localTime(new Date(recordedAt)).split('T')
  return { organizationId, aqueductId, plantId, date, time, responsibleName, notes, maintenanceDescription,
    readings: Object.fromEntries(aggregate.measurements.map(item => [item.parameterId, {
      value: item.value.toLocaleString('es-CO', { maximumSignificantDigits: 21, useGrouping: false }),
      productName: item.productName,
    }])),
  }
}

export function isVersionConflict(review: ReviewRecord) {
  return review.type === 'divergence' || (review.type === 'conflict' && review.code === 'version_mismatch')
}

export function checkReapply(local: Aggregate, parameters: { id: string; code: string; label: string; unit: string; version: number }[]) {
  if (local.measurements.some(reading => !parameters.some(parameter => parameter.id === reading.parameterId &&
    parameter.code === reading.parameterCode && parameter.label === reading.parameterLabel &&
    parameter.unit === reading.unit && parameter.version === reading.parameterVersion))) {
    throw new Error('La configuración cambió. Revisa las unidades y prepara una corrección manual.')
  }
}

interface Decision {
  entityId: string
  expectedVersion: number
  detectedAt: string
  strategy: ResolutionStrategy
  reason: string
  input?: LogInput
  expectedParameterSignature?: string
}

const stale = () => new Error('La versión del servidor cambió. Revisa la comparación actualizada antes de confirmar.')

export async function catchUp(vault: ActiveVault, transport: SyncTransport) {
  const db = vault.database
  for (let count = 0; count < 32; count++) {
    const cursor = (await db.metadata.get(cursorKey))?.value ?? '0'
    const page = await transport.pull(cursor, 6)
    if (page.status !== 'ok') throw new Error('No se pudo comprobar la versión autorizada. Los pendientes se conservaron.')
    if (page.changes.length) await vault.commit(() => reconcilePage(db, cursor, page), 'sync')
    if (!page.hasMore) return
  }
  throw new Error('Hay cambios pendientes de descargar. Sincroniza y vuelve a revisar la comparación.')
}

export async function resolveConflict(vault: ActiveVault, decision: Decision, signal: AbortSignal,
  connect = openSyncTransport) {
  const reason = decision.reason.trim()
  if (!reason || reason.length > 1000) throw new Error('Escribe un motivo de resolución de hasta 1000 caracteres.')
  if (!['server', 'reapply', 'manual'].includes(decision.strategy)) throw new Error('Selecciona una estrategia válida.')
  if (decision.strategy === 'manual' && decision.expectedParameterSignature === undefined) {
    throw new Error('Revisa el catálogo de la planta antes de confirmar la corrección.')
  }
  if (!navigator.locks || !navigator.onLine) throw new Error('La resolución requiere conexión y coordinación entre pestañas.')
  return navigator.locks.request('xie:sync:' + scopeKey(vault.scope), { signal }, async () => {
    await vault.assertCurrent()
    const transport = await connect(vault.scope, signal)
    await catchUp(vault, transport)
    const db = vault.database
    const { entityId, strategy } = decision
    const review = await db.syncConflicts.get(entityId)
    const remote = (await db.syncRecords.get(entityId))?.remote
    if (!review || !isVersionConflict(review) || !remote || remote.log.organizationId !== vault.scope.organizationId ||
        review.detectedAt !== decision.detectedAt || remote.log.version !== decision.expectedVersion) throw stale()
    const operations = await pendingByVersion(db, entityId)
    const [head] = operations
    if (!head || head.baseVersion >= remote.log.version) {
      throw new Error('No se puede verificar el estado de los pendientes. La intención local se conservó.')
    }
    // Recover the receipt of the head without submitting a new write.
    // Later operations could never have been sent while this head remained pending.
    const request = await preparePendingOperation(vault, head.operationId)
    const ack = await transport.recoverReceipt(request)
    const catalog = strategy === 'server' ? undefined : await transport.catalog()
    await catchUp(vault, transport)
    await transport.membership()
    signal.throwIfAborted()
    if (catalog) await vault.refreshCatalog(catalog)
    return vault.commit(async () => {
      signal.throwIfAborted()
      const current = await db.syncConflicts.get(entityId)
      const latestRemote = (await db.syncRecords.get(entityId))?.remote
      if (!current || current.detectedAt !== review.detectedAt || latestRemote?.log.version !== remote.log.version ||
          JSON.stringify(await pendingByVersion(db, entityId)) !== JSON.stringify(operations)) throw stale()
      if (!ack && await db.syncHistory.get(request.revisionId)) {
        throw new Error('El diario muestra la corrección, pero falta su acuse. Los pendientes se conservaron.')
      }
      const aggregate = localAggregate(remote)
      const originalRequired = (await db.operationLogs.get(entityId))?.originalRequiredParameterIds
      if (originalRequired !== undefined) aggregate.log.originalRequiredParameterIds = originalRequired
      const archive: ConflictArchive = {
        id: crypto.randomUUID(), entityId, organizationId: vault.scope.organizationId, conflict: review, remote,
        actorId: vault.scope.userId, resolvedAt: new Date().toISOString(), strategy, reason, operations,
        draft: await db.drafts.get('correction:' + entityId),
        supersededIds: operations.filter(operation => operation.operationId !== ack?.operationId).map(operation => operation.operationId),
      }
      if (ack) await storeAcknowledgement(db, head, ack)
      await db.outbox.bulkDelete(archive.supersededIds)
      await db.syncRetries.bulkDelete(archive.supersededIds)
      await db.logRevisions.bulkDelete(review.revisions.map(revision => revision.id))
      await db.drafts.delete('correction:' + entityId)
      await db.syncConflicts.delete(entityId)
      await db.operationLogs.put(aggregate.log)
      await db.measurements.where('logId').equals(entityId).delete()
      await db.measurements.bulkAdd(aggregate.measurements)
      await db.syncRecords.put({ entityId, confirmedVersion: remote.log.version, remote })
      if (strategy !== 'server') {
        if (strategy === 'reapply') {
          checkReapply(review.local, editableParameters(await activeParameters(aggregate.log.plantId, db),
            aggregate.measurements, aggregate.log.originalRequiredParameterIds))
          if (review.local.measurements.some(reading =>
            reading.samplingPoint !== aggregate.measurements.find(item => item.parameterId === reading.parameterId)?.samplingPoint)) {
            throw new Error('El punto de muestreo cambió. Revisa la versión autorizada antes de introducir una corrección.')
          }
        }
        const input = strategy === 'reapply' ? resolutionInput(review.local) : decision.input
        if (!input) throw new Error('Completa los valores de la corrección.')
        const log = await saveLog(db, input, { actorId: vault.scope.userId,
          expectedParameterSignature: strategy === 'manual' ? decision.expectedParameterSignature : undefined,
          correction: { id: entityId, expectedVersion: remote.log.version, reason },
        })
        archive.newOperationId = (await db.outbox.where('[entityId+targetVersion]').equals([entityId, log.version]).first())?.operationId
        archive.newRevisionId = (await db.logRevisions.where('[logId+version]').equals([entityId, log.version]).first())?.id
      }
      await db.syncConflictArchive.add(archive)
    }, 'sync')
  })
}
