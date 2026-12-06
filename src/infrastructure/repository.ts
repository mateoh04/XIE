import type { Aggregate, Log, Measurement, OutboxOperation, Parameter, Scope } from '../domain/models'
import { correctionReason, validateLog, validateReading, type LogInput } from '../domain/validation'
import { localTime, retainOperationalInstant } from '../domain/time'
import type { XieDatabase } from './database'
import { buildOperationRequest } from '../domain/build-operation'
import type { Workspace } from './vault'
import { StorageFault } from './storage-diagnostics'

function validate<T>(code: 'FORM_LOG_VALIDATION' | 'FORM_READING_VALIDATION' | 'FORM_TRANSPORT_VALIDATION', read: () => T): T {
  try { return read() } catch (error) {
    throw new StorageFault(code, error instanceof Error ? error.message : 'Revisa los valores del formulario.', error)
  }
}

export async function saveLog(database: XieDatabase, input: LogInput, options: {
  correction?: { id: string; expectedVersion: number; reason: string }
  replacementId?: string
  draft?: { id: string; writeId: string }
  seeded?: boolean
  expectedParameterSignature?: string
  actorId?: string
} = {}) {
  if (typeof input.responsibleName === 'string' && !input.responsibleName.trim()) {
    throw new StorageFault('FORM_REQUIRED_RESPONSIBLE', 'Completa el campo Responsable.')
  }
  const data = validate('FORM_LOG_VALIDATION', () => validateLog(input))
  const { correction } = options
  const reason = correction ? correctionReason.safeParse(correction.reason) : undefined
  if (reason && !reason.success) throw new StorageFault('FORM_CORRECTION_REASON', 'Escribe el motivo de la corrección.', reason.error)
  return database.transaction('rw', [
    database.organizations, database.aqueducts, database.plants, database.plantParameters,
    database.operationLogs, database.measurements, database.logRevisions, database.outbox, database.drafts,
    ...(database.protectedSchema ? [database.syncConflicts] : []),
  ], async () => {
    const { organizationId, aqueductId, plantId } = data
    const [org, aqueduct, plant] = await Promise.all([
      database.organizations.get(organizationId), database.aqueducts.get(aqueductId), database.plants.get(plantId),
    ])
    if (!org || aqueduct?.organizationId !== org.id || plant?.aqueductId !== aqueductId || plant.available === false) {
      throw new StorageFault('CATALOG_MISMATCH', 'La organización, el acueducto y la planta no corresponden.')
    }
    const current = correction ? await database.operationLogs.get(correction.id) : undefined
    if (current && database.protectedSchema && await database.syncConflicts.get(current.id)) {
      throw new StorageFault('CONFLICT_REVIEW', 'Este registro requiere revisión antes de continuar con las correcciones.')
    }
    if (correction && (!current || current.version !== correction.expectedVersion)) {
      throw new StorageFault('FORM_STALE_REVISION', 'El registro cambió en otra pestaña. Consulta la versión vigente antes de corregirlo.')
    }
    if (current && (current.plantId !== plantId || current.aqueductId !== aqueductId || current.organizationId !== organizationId)) {
      throw new StorageFault('CATALOG_MISMATCH', 'Una corrección no puede trasladar el registro a otra planta.')
    }
    const id = current?.id ?? options.replacementId ?? crypto.randomUUID()
    if (!current && options.replacementId && await database.operationLogs.get(id)) {
      throw new StorageFault('FORM_STALE_REVISION', 'El registro cambió antes de recuperar la creación.')
    }
    const now = new Date().toISOString()
    const log: Log = {
      id, organizationId, aqueductId, plantId,
      recordedAt: retainOperationalInstant(current?.recordedAt, data.date, data.time, data.recordedAt),
      responsibleName: data.responsibleName,
      notes: data.notes, maintenanceDescription: data.maintenanceDescription, createdAt: current?.createdAt ?? now,
      updatedAt: now, version: (current?.version ?? 0) + 1, seeded: current?.seeded ?? options.seeded ?? false,
      ...(current?.originalRequiredParameterIds !== undefined && { originalRequiredParameterIds: current.originalRequiredParameterIds }),
    }
    const previous = current ? await database.measurements.where('logId').equals(id).toArray() : []
    const active = await activeParameters(plantId, database)
    const parameters = editableParameters(active, previous, current?.originalRequiredParameterIds)
    if (options.expectedParameterSignature !== undefined &&
        options.expectedParameterSignature !== parameterSignature(parameters)) {
      throw new StorageFault('CATALOG_MISMATCH', 'La configuración de la planta cambió. Abre el formulario de nuevo.')
    }
    const measurements: Measurement[] = []
    for (const parameter of parameters) {
      const reading = data.readings[parameter.id]
      const value = validate('FORM_READING_VALIDATION', () => validateReading(parameter, reading))
      if (value === undefined) continue
      const before = previous.find(item => item.parameterId === parameter.id)
      measurements.push({
        id: before?.id ?? crypto.randomUUID(), logId: id, parameterId: parameter.id,
        parameterCode: parameter.code, parameterLabel: parameter.label, parameterVersion: parameter.version,
        unit: parameter.unit, value, productName: reading?.productName || undefined, samplingPoint: before?.samplingPoint,
      })
    }
    if (Object.keys(data.readings).some(key => !parameters.some(parameter => parameter.id === key))) {
      throw new StorageFault('CATALOG_MISMATCH', 'La configuración de la planta cambió. Abre el formulario de nuevo.')
    }
    const snapshot: Aggregate = { log, measurements }
    const revision = {
      id: crypto.randomUUID(), logId: id, version: log.version, changedAt: now,
      changedBy: options.actorId ?? log.responsibleName, reason: reason?.data ?? 'Creación del registro', snapshot,
    }
    const operation: OutboxOperation | undefined = options.seeded ? undefined : {
      operationId: crypto.randomUUID(), organizationId, entityType: 'operationLog', entityId: id,
      operationType: current ? 'update' : 'create', payload: snapshot, baseVersion: log.version - 1,
      targetVersion: log.version, createdAt: now, attempts: 0, status: 'pending', lastError: null,
    }
    const actorId = options.actorId
    if (actorId && operation) validate('FORM_TRANSPORT_VALIDATION', () => buildOperationRequest({ userId: actorId, organizationId }, operation, revision))
    await database.operationLogs.put(log)
    await database.measurements.where('logId').equals(id).delete()
    await database.measurements.bulkAdd(measurements)
    await database.logRevisions.add(revision)
    if (operation) await database.outbox.add(operation)
    if (options.draft) {
      const draft = await database.drafts.get(options.draft.id)
      if (draft?.writeId === options.draft.writeId) await database.drafts.delete(draft.id)
    }
    return log
  })
}

export async function activeParameters(plantId: string, database: XieDatabase) {
  const parameters = await database.plantParameters.where('plantId').equals(plantId).sortBy('displayOrder')
  return parameters.filter(parameter => parameter.active)
}

export function parameterSignature(parameters: Parameter[]) {
  return JSON.stringify(parameters.map(({ id, code, label, unit, version, required, productName }) =>
    [id, code, label, unit, version, required, productName]))
}

export function editableParameters(active: Parameter[], previous: Measurement[], originalRequired?: string[] | null): Parameter[] {
  const required = originalRequired === undefined ? undefined : new Set(originalRequired ?? [])
  const historical = previous.map((measurement, index) => ({
    id: measurement.parameterId, plantId: '', code: measurement.parameterCode,
    label: measurement.parameterLabel, unit: measurement.unit, version: measurement.parameterVersion,
    active: true, required: required?.has(measurement.parameterId) ??
      (active.find(parameter => parameter.id === measurement.parameterId)?.required ?? false),
    displayOrder: index, productName: measurement.productName,
  }))
  return [...historical, ...active.filter(parameter => !previous.some(item => item.parameterId === parameter.id))
    .map(parameter => required ? { ...parameter, required: required.has(parameter.id) } : parameter)]
}

export function getRecord(id: string, database: XieDatabase) {
  const protectedTables = database.protectedSchema ? [database.syncHistory, database.syncRecords, database.syncConflicts] : []
  return database.transaction('r', [database.operationLogs, database.measurements, database.logRevisions, database.outbox, ...protectedTables], async () => {
    const log = await database.operationLogs.get(id)
    if (!log) return null
    const measurements = await database.measurements.where('logId').equals(id).toArray()
    const revisions = await database.logRevisions.where('logId').equals(id).sortBy('version')
    const pending = await database.outbox.where('entityId').equals(id).count()
    const [authoritative, state, review] = database.protectedSchema ? await Promise.all([
      database.syncHistory.where('entityId').equals(id).toArray(), database.syncRecords.get(id), database.syncConflicts.get(id),
    ]) : [[], undefined, undefined]
    const history = [...revisions.filter(local => !authoritative.some(remote => remote.id === local.id)), ...authoritative]
      .sort((a, b) => b.version - a.version || a.id.localeCompare(b.id))
    return {
      log, measurements, revisions: history, pending, review,
      synchronized: !pending && !review && (state?.confirmedVersion ?? 0) >= log.version,
      legacyHistoryIncomplete: Boolean(state?.remote && authoritative.length < state.remote.log.version),
    }
  })
}

export function logsForPlant(plantId: string, database: XieDatabase) {
  return database.operationLogs.where('[plantId+recordedAt]').between([plantId, ''], [plantId, '\uffff']).reverse().toArray()
}

export function pendingForOrganization(organizationId: string, database: XieDatabase) {
  return database.outbox.where('[organizationId+status]').equals([organizationId, 'pending']).sortBy('createdAt')
}

export function preparePendingOperation(workspace: Workspace, operationId: string) {
  const { database, scope } = workspace
  return database.transaction('r', [database.outbox, database.logRevisions], async () => {
    const operation = await database.outbox.get(operationId)
    if (!operation) throw new Error('No existe una operación pendiente con esa identificación.')
    const revision = await database.logRevisions.where('[logId+version]').equals([operation.entityId, operation.targetVersion]).first()
    if (!revision) throw new Error('No se encontró la revisión inmutable de la operación.')
    return buildOperationRequest(scope, operation, revision)
  })
}

export function filterHistory(logs: Log[], from: string, to: string, search: string) {
  const term = search.trim().toLocaleLowerCase('es-CO')
  return logs.filter(log => {
    const date = localTime(new Date(log.recordedAt)).slice(0, 10)
    return (!from || date >= from) && (!to || date <= to) &&
      [log.responsibleName, log.notes].some(text => text.toLocaleLowerCase('es-CO').includes(term))
  })
}

export function dashboardCounts(logs: Log[], now = new Date()) {
  const today = localTime(now).slice(0, 10)
  return {
    monthly: logs.filter(log => localTime(new Date(log.recordedAt)).startsWith(today.slice(0, 7))).length,
    today: logs.filter(log => localTime(new Date(log.createdAt)).startsWith(today)).length,
  }
}

export function scopeOf(log: Log): Scope {
  return { organizationId: log.organizationId, aqueductId: log.aqueductId, plantId: log.plantId }
}
