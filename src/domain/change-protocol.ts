import { z } from 'zod'
import type { ApplyOperationLogRequest } from './sync-protocol'

const uuid = z.uuid()
const version = z.number().int().min(1).max(2147483647)
const time = z.iso.datetime({ offset: true })
const cursor = z.string().regex(/^(0|[1-9]\d{0,18})$/).refine(value => BigInt(value) <= 9223372036854775807n)

const snapshot = z.strictObject({
  log: z.strictObject({
    id: uuid, organizationId: uuid, aqueductId: uuid, plantId: uuid, version,
    recordedAt: time, createdAt: time, updatedAt: time,
    responsibleName: z.string().min(1), notes: z.string(), maintenanceDescription: z.string(),
  }),
  measurements: z.array(z.strictObject({
    id: uuid, parameterId: uuid, parameterCode: z.string().min(1), parameterLabel: z.string().min(1),
    parameterVersion: version, value: z.number(), unit: z.string(),
    productName: z.string().nullable(), samplingPoint: z.string().nullable(),
  })).max(256),
}).refine(data => new Set(data.measurements.map(item => item.id)).size === data.measurements.length &&
  new Set(data.measurements.map(item => item.parameterId)).size === data.measurements.length)

const revision = z.strictObject({
  id: uuid, version, changedAt: time, changedBy: uuid, reason: z.string().min(1), snapshot,
})
const change = z.strictObject({
  position: cursor, entityId: uuid, version, kind: z.enum(['bootstrap', 'create', 'update']),
  operationId: uuid.nullable(), revisionId: uuid.nullable(), appliedAt: time,
  snapshot, revisions: z.array(revision),
})
const page = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('forbidden') }),
  z.strictObject({ status: z.literal('validation_error'), code: z.enum(['invalid_page', 'invalid_cursor']) }),
  z.strictObject({ status: z.literal('ok'), organizationId: uuid, nextCursor: cursor, hasMore: z.boolean(), changes: z.array(change).max(32) }),
])
const ack = z.strictObject({
  status: z.enum(['applied', 'already_applied']), operationId: uuid, entityId: uuid,
  serverVersion: version, revisionId: uuid, appliedAt: time,
})
const conflict = z.union([
  z.strictObject({
    status: z.literal('conflict'), code: z.literal('version_mismatch'), operationId: uuid, entityId: uuid,
    serverVersion: version, serverSnapshot: snapshot,
  }),
  z.strictObject({
    status: z.literal('conflict'), code: z.literal('not_found'), operationId: uuid, entityId: uuid,
    serverVersion: z.null(), serverSnapshot: z.null(),
  }),
])
const retired = z.strictObject({ status: z.literal('retired'), operationId: uuid, entityId: uuid, revisionId: uuid, retiredAt: time })
const push = z.union([ack, conflict, retired,
  z.strictObject({ status: z.literal('forbidden') }),
  z.strictObject({
    status: z.literal('configuration_conflict'), code: z.enum(['snapshot_mismatch', 'unverified_parameter_version']),
    operationId: uuid, entityId: uuid, parameterId: uuid,
  }),
  z.strictObject({
    status: z.literal('validation_error'),
    code: z.enum(['invalid_request', 'operation_id_reused', 'required_measurement_missing', 'parameter_outside_plant', 'aggregate_constraint']),
  }),
])
export type ChangePage = Extract<z.infer<typeof page>, { status: 'ok' }>
export type Acknowledgement = z.infer<typeof ack>
export type Retirement = z.infer<typeof retired>
export type JournalSnapshot = z.infer<typeof snapshot>

export class SyncProtocolError extends Error {
  constructor() { super('El servidor devolvió una respuesta que no corresponde al protocolo.') }
}

function scopeMatches(item: JournalSnapshot, scope: JournalSnapshot['log']) {
  return item.log.id === scope.id && item.log.organizationId === scope.organizationId &&
    item.log.aqueductId === scope.aqueductId && item.log.plantId === scope.plantId
}

export function parsePush(raw: unknown, request: ApplyOperationLogRequest) {
  const result = push.safeParse(raw)
  if (!result.success) throw new SyncProtocolError()
  const value = result.data
  if ('operationId' in value && (value.operationId !== request.operationId || value.entityId !== request.entityId)) throw new SyncProtocolError()
  if ('revisionId' in value && (value.revisionId !== request.revisionId ||
      ('serverVersion' in value && value.serverVersion !== request.targetVersion))) throw new SyncProtocolError()
  if ('parameterId' in value && !request.measurements.some(item => item.parameterId === value.parameterId)) throw new SyncProtocolError()
  if ('serverSnapshot' in value && value.serverSnapshot && (!scopeMatches(value.serverSnapshot, {
    ...value.serverSnapshot.log, ...request, id: request.entityId,
  }) || value.serverSnapshot.log.version !== value.serverVersion)) throw new SyncProtocolError()
  return value
}

export function parsePage(raw: unknown, organizationId: string, after: string, limit: number) {
  const result = page.safeParse(raw)
  if (!result.success) throw new SyncProtocolError()
  const value = result.data
  if (value.status !== 'ok') return value
  if (value.organizationId !== organizationId || value.changes.length > limit ||
      (value.hasMore && !value.changes.length)) throw new SyncProtocolError()
  let position = BigInt(after)
  for (const item of value.changes) {
    position += 1n
    const log = item.snapshot.log
    if (BigInt(item.position) !== position || log.organizationId !== organizationId ||
      log.id !== item.entityId || log.version !== item.version ||
      item.revisions.some(entry => !scopeMatches(entry.snapshot, log) ||
        entry.snapshot.log.version !== entry.version || entry.version > item.version) ||
      new Set(item.revisions.map(entry => entry.version)).size !== item.revisions.length ||
      (item.kind !== 'bootstrap' && (!item.operationId || item.revisions.length !== 1 ||
        item.revisions[0].version !== item.version || item.revisions[0].id !== item.revisionId))) {
      throw new SyncProtocolError()
    }
  }
  if (value.nextCursor !== String(position)) throw new SyncProtocolError()
  return value
}
