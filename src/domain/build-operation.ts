import { z } from 'zod'
import type { OutboxOperation, Revision } from './models'
import type { ApplyOperationLogRequest, RemoteMeasurement } from './sync-protocol'

const canonicalUuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
const stamp = z.iso.datetime({ offset: true }).refine(value =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/.test(value))
const nonblank = (max: number) => z.string().max(max).refine(value => /\S/.test(value))
const version = z.number().int().min(1).max(2147483647)
const measurement = z.strictObject({
  id: canonicalUuid, parameterId: canonicalUuid, parameterCode: nonblank(100),
  parameterLabel: nonblank(300), parameterVersion: version, value: z.number(), unit: z.string().max(100),
  productName: z.string().max(300).nullish(), samplingPoint: z.string().max(300).nullish(),
}).refine(item => item.parameterCode !== 'dosage' || Boolean(item.productName?.trim()))
const requestSchema = z.strictObject({
  protocolVersion: z.literal(1), operationId: canonicalUuid, organizationId: canonicalUuid, aqueductId: canonicalUuid,
  plantId: canonicalUuid, entityId: canonicalUuid, operationType: z.enum(['create', 'update']),
  baseVersion: z.number().int().min(0).max(2147483646), targetVersion: version,
  record: z.strictObject({
    recordedAt: stamp, responsibleName: nonblank(200), notes: z.string().max(10000), maintenanceDescription: z.string().max(10000),
  }), measurements: z.array(measurement).max(256), revisionId: canonicalUuid, reason: nonblank(1000), clientChangedAt: stamp,
}).refine(input => input.targetVersion === input.baseVersion + 1 &&
  (input.operationType === 'create') === (input.baseVersion === 0) &&
  new Set(input.measurements.map(item => item.parameterId)).size === input.measurements.length &&
  new Set(input.measurements.map(item => item.id)).size === input.measurements.length)

function wireMeasurement(item: Revision['snapshot']['measurements'][number]): RemoteMeasurement {
  return {
    id: item.id, parameterId: item.parameterId, parameterCode: item.parameterCode,
    parameterLabel: item.parameterLabel, parameterVersion: item.parameterVersion, value: item.value,
    unit: item.unit, productName: item.productName ?? null, samplingPoint: item.samplingPoint ?? null,
  }
}

export function buildOperationRequest(
  scope: { userId: string; organizationId: string } | undefined,
  operation: OutboxOperation,
  revision: Revision,
): ApplyOperationLogRequest {
  const { log, measurements } = revision.snapshot
  if (!scope || !canonicalUuid.safeParse(scope.userId).success || log.seeded || operation.payload.log.seeded ||
      operation.organizationId !== scope.organizationId || log.organizationId !== scope.organizationId ||
      revision.changedBy !== scope.userId || operation.entityType !== 'operationLog' || operation.status !== 'pending' ||
      revision.logId !== operation.entityId || log.id !== operation.entityId ||
      revision.version !== operation.targetVersion || log.version !== operation.targetVersion ||
      measurements.some(item => item.logId !== log.id) ||
      JSON.stringify(revision.snapshot) !== JSON.stringify(operation.payload)) {
    throw new Error('La operación no corresponde a la revisión inmutable de este espacio.')
  }
  const result = requestSchema.safeParse({
    protocolVersion: 1, operationId: operation.operationId, organizationId: log.organizationId,
    aqueductId: log.aqueductId, plantId: log.plantId, entityId: log.id, operationType: operation.operationType,
    baseVersion: operation.baseVersion, targetVersion: operation.targetVersion,
    record: { recordedAt: log.recordedAt, responsibleName: log.responsibleName, notes: log.notes, maintenanceDescription: log.maintenanceDescription },
    measurements: measurements.map(wireMeasurement).sort((a, b) => a.parameterId.localeCompare(b.parameterId)),
    revisionId: revision.id, reason: revision.reason, clientChangedAt: revision.changedAt,
  })
  if (!result.success) {
    throw new Error('La operación supera los límites o no cumple el protocolo remoto.', { cause: result.error })
  }
  if (new TextEncoder().encode(JSON.stringify(result.data)).byteLength > 240 * 1024) {
    throw new Error('La operación supera los límites o no cumple el protocolo remoto.')
  }
  return result.data
}
