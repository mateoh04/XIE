import type { ChangePage, Acknowledgement, JournalSnapshot } from '../domain/change-protocol'
import type { Aggregate, OutboxOperation, Revision } from '../domain/models'
import type { ReviewRecord } from './sync-state'
import type { XieDatabase } from './database'

export const cursorKey = 'sync:cursor'
export const lastSyncKey = 'sync:last-success'

export function localAggregate(source: JournalSnapshot): Aggregate {
  return {
    log: { ...source.log, seeded: false },
    measurements: source.measurements.map(item => ({
      ...item, logId: source.log.id, productName: item.productName ?? undefined,
      samplingPoint: item.samplingPoint ?? undefined,
    })),
  }
}

export async function pendingByVersion(db: XieDatabase, entityId: string) {
  return (await db.outbox.where('entityId').equals(entityId).toArray()).sort((a, b) => a.targetVersion - b.targetVersion)
}

export async function preserveReview(db: XieDatabase, pending: OutboxOperation[], type: ReviewRecord['type'],
  remote?: JournalSnapshot, code?: string) {
  const first = pending[0]
  if (!first) return
  const entityId = first.entityId
  const prior = await db.syncConflicts.get(entityId)
  const shadow = remote ?? prior?.remote
  const versions = new Set(pending.map(operation => operation.targetVersion))
  const revisions = (await db.logRevisions.where('logId').equals(entityId).toArray())
    .filter(revision => versions.has(revision.version))
  await db.syncConflicts.put({
    id: prior?.id ?? crypto.randomUUID(), entityId, type: prior?.type ?? type, detectedAt: prior?.detectedAt ?? new Date().toISOString(),
    code: prior?.code ?? code,
    local: pending[pending.length - 1].payload, revisions, pendingIds: pending.map(item => item.operationId),
    remote: shadow, remoteVersion: shadow?.log.version,
  })
}

export async function storeAcknowledgement(db: XieDatabase, operation: OutboxOperation, ack: Acknowledgement) {
  const current = await db.outbox.get(operation.operationId)
  if (!current || current.entityId !== operation.entityId || current.targetVersion !== ack.serverVersion) {
    throw new Error('El pendiente cambió antes de guardar su acuse.')
  }
  const state = await db.syncRecords.get(ack.entityId)
  await db.syncReceipts.add(ack)
  await db.syncRecords.put({
    entityId: ack.entityId, confirmedVersion: Math.max(state?.confirmedVersion ?? 0, ack.serverVersion), remote: state?.remote,
  })
  await db.syncRetries.delete(operation.operationId)
  await db.outbox.delete(operation.operationId)
}

function serverRevision(entry: ChangePage['changes'][number]['revisions'][number]): Revision {
  return { ...entry, logId: entry.snapshot.log.id, snapshot: localAggregate(entry.snapshot) }
}

export async function reconcilePage(db: XieDatabase, expectedCursor: string, page: ChangePage) {
  if (((await db.metadata.get(cursorKey))?.value ?? '0') !== expectedCursor) {
    throw new Error('El cursor local cambió durante la descarga. Vuelve a sincronizar.')
  }
  for (const change of page.changes) {
    const { snapshot, entityId, version } = change
    const { log } = snapshot
    const [plant, aqueduct, original, state, pending] = await Promise.all([
      db.plants.get(log.plantId), db.aqueducts.get(log.aqueductId), db.operationLogs.get(entityId),
      db.syncRecords.get(entityId), pendingByVersion(db, entityId),
    ])
    if (log.organizationId !== page.organizationId || plant?.aqueductId !== log.aqueductId ||
        aqueduct?.organizationId !== page.organizationId ||
        (original && (original.organizationId !== log.organizationId || original.plantId !== log.plantId ||
          original.aqueductId !== log.aqueductId))) {
      throw new Error('El registro remoto no coincide con el catálogo local. Verifica el acceso y el catálogo.')
    }
    for (const entry of change.revisions) {
      await db.syncHistory.put({ ...serverRevision(entry), entityId })
    }

    const remote = !state?.remote || version >= state.remote.log.version ? snapshot : state.remote
    let confirmedVersion = state?.confirmedVersion ?? 0
    if (pending.length) {
      const own = change.operationId ? pending.find(item => item.operationId === change.operationId) : undefined
      const ownRevision = own ? await db.logRevisions.where('[logId+version]').equals([entityId, own.targetVersion]).first() : undefined
      const isOwnUnacknowledged = own && own.targetVersion === version && ownRevision?.id === change.revisionId
      const acknowledged = change.operationId && await db.syncReceipts.get(change.operationId)
      const isAcknowledged = acknowledged && acknowledged.serverVersion === version && acknowledged.revisionId === change.revisionId
      if (await db.syncConflicts.get(entityId) || (version > pending[0].baseVersion && !isOwnUnacknowledged && !isAcknowledged)) {
        await preserveReview(db, pending, 'divergence', remote)
      }
      // A matching journal entry cannot retire a pending operation. Only the RPC receipt can.
    } else {
      confirmedVersion = Math.max(confirmedVersion, version)
      if (version >= (original?.version ?? 0)) {
        const aggregate = localAggregate(snapshot)
        if (original?.originalRequiredParameterIds !== undefined) {
          aggregate.log.originalRequiredParameterIds = original.originalRequiredParameterIds
        }
        await db.operationLogs.put(aggregate.log)
        await db.measurements.where('logId').equals(entityId).delete()
        await db.measurements.bulkAdd(aggregate.measurements)
      }
    }
    await db.syncRecords.put({ entityId, confirmedVersion, remote })
  }
  await db.metadata.put({ key: cursorKey, value: page.nextCursor })
  await db.metadata.put({ key: lastSyncKey, value: new Date().toISOString() })
}
