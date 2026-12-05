import type { Scope } from '../domain/models'
import { reportBounds, reportStatistics, type OperationReport, type ReportPeriod, type ReportRecord } from '../domain/operation-report'
import { ActiveVault, type Workspace } from './vault'

export const reportLimits = { records: 500, measurements: 5_000, field: 25_000, text: 500_000 }

export function reportWorkspaceAvailable(workspace: Workspace, organizationId: string) {
  return workspace.database.protectedSchema
    ? workspace instanceof ActiveVault && workspace.scope.organizationId === organizationId && workspace.isUsable()
    : !workspace.scope
}

export async function readOperationReport(workspace: Workspace, scope: Scope, period: ReportPeriod,
  includePending: boolean, now = new Date()): Promise<OperationReport> {
  const { start, end } = reportBounds(period)
  const db = workspace.database
  const ensureActive = () => {
    if (!reportWorkspaceAvailable(workspace, scope.organizationId)) throw new Error('Abre el espacio autorizado para consultar el informe.')
  }
  ensureActive()
  const model = await db.transaction('r', [
    db.organizations, db.aqueducts, db.plants, db.operationLogs, db.measurements, db.outbox,
    ...(db.protectedSchema ? [db.syncRecords, db.syncConflicts] : []),
  ], async () => {
    const [organization, aqueduct, plant] = await Promise.all([
      db.organizations.get(scope.organizationId), db.aqueducts.get(scope.aqueductId), db.plants.get(scope.plantId),
    ])
    if (!organization || organization.isDemo === db.protectedSchema ||
        aqueduct?.organizationId !== organization.id || plant?.aqueductId !== aqueduct.id) {
      throw new Error('La planta no corresponde al catálogo de este espacio.')
    }
    const logs = await db.operationLogs.where('plantId').equals(plant.id).filter(log => {
      const instant = Date.parse(log.recordedAt)
      return log.organizationId === organization.id && log.aqueductId === aqueduct.id && instant >= start && instant < end
    }).limit(reportLimits.records + 1).toArray()
    if (logs.length > reportLimits.records) throw new Error('El periodo supera 500 registros. Selecciona un periodo más corto.')
    const ids = logs.map(log => log.id)
    const [pending, confirmed, reviews] = db.protectedSchema ? await Promise.all([
      db.outbox.where('entityId').anyOf(ids).keys(),
      db.syncRecords.bulkGet(ids), db.syncConflicts.bulkGet(ids),
    ]) : [[], [], []]
    const pendingIds = new Set(pending)
    const counts = { demo: 0, pending: 0, review: 0, synced: 0 }
    const records: ReportRecord[] = []
    for (const [index, log] of logs.entries()) {
      const status = organization.isDemo ? 'demo' : reviews[index] ? 'review'
        : pendingIds.has(log.id) || (confirmed[index]?.confirmedVersion ?? 0) < log.version ? 'pending' : 'synced'
      counts[status]++
      if (status === 'review' || (status === 'pending' && !includePending)) continue
      const { id, recordedAt, responsibleName, maintenanceDescription, notes, version } = log
      records.push({ id, recordedAt, responsibleName, maintenanceDescription, notes, version, status, readings: [] })
    }
    const byId = new Map(records.map(record => [record.id, record]))
    const measurements = await db.measurements.where('logId').anyOf([...byId.keys()])
      .limit(reportLimits.measurements + 1).toArray()
    if (measurements.length > reportLimits.measurements) {
      throw new Error('El periodo supera 5.000 mediciones. Selecciona un periodo más corto.')
    }
    let textLength = 0
    const countText = (fields: (string | undefined)[]) => {
      for (const field of fields) {
        const size = field?.length ?? 0
        textLength += size
        if (size > reportLimits.field || textLength > reportLimits.text) {
          throw new Error('El informe contiene demasiado texto. Reduce el periodo o revisa los campos extensos.')
        }
      }
    }
    countText([organization.name, aqueduct.name, plant.name])
    for (const record of records) countText([record.responsibleName, record.maintenanceDescription, record.notes])
    let measurementCount = 0
    for (const reading of measurements) {
      if (!Number.isFinite(reading.value)) continue
      const { logId, parameterCode, parameterLabel, parameterVersion, value, unit, productName, samplingPoint } = reading
      countText([parameterCode, parameterLabel, unit, productName, samplingPoint])
      byId.get(logId)!.readings.push({ parameterCode, parameterLabel, parameterVersion, value, unit, productName, samplingPoint })
      measurementCount++
    }
    records.sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt) || a.id.localeCompare(b.id))
    return {
      organization: organization.name, aqueduct: aqueduct.name, plant: plant.name, period,
      generatedAt: now.toISOString(), demo: organization.isDemo, provisional: organization.isDemo || (includePending && counts.pending > 0),
      includePending, counts, excludedPending: includePending ? 0 : counts.pending, excludedReviews: counts.review,
      measurementCount, records, statistics: reportStatistics(records),
    }
  })
  ensureActive()
  return model
}
