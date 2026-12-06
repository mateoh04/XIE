import { correctionReason, validateLog, validateReading, type LogInput } from '../domain/validation'
import type { ApplyOperationLogRequest } from '../domain/sync-protocol'
import { catchUp } from './conflict-resolution'
import { editableParameters, parameterSignature, preparePendingOperation, saveLog } from './repository'
import { localAggregate, pendingByVersion, storeAcknowledgement } from './sync-reconciliation'
import type { ReviewRecord } from './sync-state'
import { openSyncTransport } from './sync-transport'
import { scopeKey, type ActiveVault } from './vault'

export function isConfigurationReview(review: ReviewRecord) {
  return review.type === 'configuration_conflict' ||
    (review.type === 'validation_error' && review.code === 'required_measurement_missing')
}

export interface RecoveryDecision {
  entityId: string
  detectedAt: string
  remoteVersion?: number
  catalogVersion: number
  signature: string
  reason: string
  input: LogInput
}

interface RecoveryPlan {
  decision: RecoveryDecision
  requests: ApplyOperationLogRequest[]
}

export const recoveryKey = (entityId: string) => 'sync:configuration-recovery:' + entityId

const changed = () => new Error('Cambió el catálogo o el registro del servidor. Revisa la comparación y confirma una nueva decisión.')

export async function recoverConfiguration(vault: ActiveVault, decision: RecoveryDecision, signal: AbortSignal,
  connect = openSyncTransport) {
  correctionReason.parse(decision.reason)
  const input = validateLog(decision.input)
  if (!navigator.locks || !navigator.onLine) throw new Error('Conéctate para recuperar esta operación.')
  return navigator.locks.request('xie:sync:' + scopeKey(vault.scope), { signal }, async () => {
    await vault.assertCurrent()
    const db = vault.database
    const { entityId } = decision
    const key = recoveryKey(entityId)
    const transport = await connect(vault.scope, signal)
    const operations = await pendingByVersion(db, entityId)
    const review = await db.syncConflicts.get(entityId)
    const scope = review?.local.log
    if (!review || !isConfigurationReview(review) || !scope || !operations.length ||
        scope.organizationId !== vault.scope.organizationId || scope.organizationId !== input.organizationId ||
        scope.plantId !== input.plantId || scope.aqueductId !== input.aqueductId || review.detectedAt !== decision.detectedAt) throw changed()

    async function verify() {
      await catchUp(vault, transport)
      const remote = (await db.syncRecords.get(entityId))?.remote
      if (remote?.log.version !== decision.remoteVersion || (!remote && operations[0].baseVersion !== 0)) throw changed()
      const catalog = await transport.catalog()
      const plant = catalog.plants.find(item => item.id === input.plantId && item.aqueductId === input.aqueductId)
      if (plant?.parameterConfigVersion !== decision.catalogVersion) {
        await vault.refreshCatalog(catalog)
        throw changed()
      }
      const required = remote ? (await transport.originalRequirements([entityId]))?.[0].original_required_parameter_ids : undefined
      if (remote && required === undefined) throw changed()
      if (required !== undefined && JSON.stringify((await db.operationLogs.get(entityId))?.originalRequiredParameterIds) !== JSON.stringify(required)) {
        await vault.commit(() => db.operationLogs.update(entityId, { originalRequiredParameterIds: required }), 'sync')
      }
      const parameters = editableParameters(catalog.parameters.filter(item => item.plantId === input.plantId && item.active)
        .sort((a, b) => a.displayOrder - b.displayOrder || a.id.localeCompare(b.id)),
        remote ? localAggregate(remote).measurements : [], required)
      if (parameterSignature(parameters) !== decision.signature) throw changed()
      if (Object.keys(input.readings).some(id => !parameters.some(item => item.id === id))) throw changed()
      for (const parameter of parameters) validateReading(parameter, input.readings[parameter.id])
      await vault.refreshCatalog(catalog)
      return { remote, required }
    }

    await verify()
    const requests = await Promise.all(operations.map(operation => preparePendingOperation(vault, operation.operationId)))
    const previous = await db.metadata.get(key)
    const plan = previous ? JSON.parse(previous.value) as RecoveryPlan : undefined
    if (plan && JSON.stringify(plan.requests) !== JSON.stringify(requests)) throw changed()
    const serialized = JSON.stringify({ decision, requests } satisfies RecoveryPlan)
    await vault.commit(() => db.metadata.put({ key, value: serialized }), 'sync')

    const dispositions: Awaited<ReturnType<typeof transport.resolveOrRetire>>[] = []
    for (const request of requests) {
      signal.throwIfAborted()
      dispositions.push(await transport.resolveOrRetire(request))
    }
    const { remote, required } = await verify()
    await transport.membership()
    return vault.commit(async () => {
      signal.throwIfAborted()
      if ((await db.metadata.get(key))?.value !== serialized ||
          JSON.stringify(await pendingByVersion(db, entityId)) !== JSON.stringify(operations) ||
          (await db.syncRecords.get(entityId))?.remote?.log.version !== decision.remoteVersion ||
          (await db.plants.get(input.plantId))?.parameterConfigVersion !== decision.catalogVersion) throw changed()
      const revisions = await db.logRevisions.where('logId').equals(entityId).toArray()
      const draft = await db.drafts.get('correction:' + entityId)
      const retirements = dispositions.filter(item => item.status === 'retired')
      const supersededIds = retirements.map(item => item.operationId)
      for (const outcome of dispositions) {
        if (outcome.status === 'already_applied') {
          const original = operations.find(operation => operation.operationId === outcome.operationId)!
          if (!remote || !(await db.syncHistory.get(outcome.revisionId))) throw changed()
          await storeAcknowledgement(db, original, outcome)
        } else if (await db.syncHistory.get(outcome.revisionId)) throw changed()
      }
      await db.outbox.bulkDelete(supersededIds)
      await db.syncRetries.bulkDelete(supersededIds)
      const versions = new Set(operations.map(operation => operation.targetVersion))
      const originalRevisions = revisions.filter(revision => versions.has(revision.version))
      await db.logRevisions.bulkDelete(originalRevisions.map(revision => revision.id))
      await db.drafts.delete('correction:' + entityId)
      await db.syncConflicts.delete(entityId)
      await db.measurements.where('logId').equals(entityId).delete()
      if (remote) {
        const aggregate = localAggregate(remote)
        aggregate.log.originalRequiredParameterIds = required
        await db.operationLogs.put(aggregate.log)
        await db.measurements.bulkAdd(aggregate.measurements)
        await db.syncRecords.put({ entityId, confirmedVersion: remote.log.version, remote })
      } else {
        await db.operationLogs.delete(entityId)
        await db.syncRecords.delete(entityId)
      }
      const updated = await saveLog(db, decision.input, {
        actorId: vault.scope.userId, expectedParameterSignature: decision.signature,
        ...(remote ? { correction: { id: entityId, expectedVersion: remote.log.version, reason: decision.reason } }
          : { replacementId: entityId }),
      })
      await db.syncConflictArchive.add({
        id: crypto.randomUUID(), entityId, organizationId: vault.scope.organizationId, actorId: vault.scope.userId,
        conflict: { ...review, revisions: originalRevisions }, remote, strategy: 'manual', reason: decision.reason,
        resolvedAt: new Date().toISOString(), operations, requests, retirements, draft, supersededIds,
        newOperationId: (await db.outbox.where('[entityId+targetVersion]').equals([entityId, updated.version]).first())?.operationId,
        newRevisionId: (await db.logRevisions.where('[logId+version]').equals([entityId, updated.version]).first())?.id,
      })
      await db.metadata.delete(key)
    }, 'sync')
  })
}
