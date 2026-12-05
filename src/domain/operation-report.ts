import { z } from 'zod'
import { localTime, operationalTime } from './time'
import type { Log, Measurement } from './models'

export interface ReportPeriod { from: string; to: string }
export const reportShortcuts = {
  today: 'Hoy', week: 'Últimos 7 días', month: 'Este mes', previous: 'Mes anterior',
} as const
export function reportPeriod(shortcut: keyof typeof reportShortcuts, now = new Date()): ReportPeriod {
  const today = localTime(now).slice(0, 10)
  const day = new Date(today + 'T00:00:00Z')
  const first = today.slice(0, 7) + '-01'
  if (shortcut === 'today') return { from: today, to: today }
  if (shortcut === 'month') {
    day.setUTCMonth(day.getUTCMonth() + 1, 0)
    return { from: first, to: day.toISOString().slice(0, 10) }
  }
  if (shortcut === 'week') {
    day.setUTCDate(day.getUTCDate() - 6)
    return { from: day.toISOString().slice(0, 10), to: today }
  }
  day.setUTCDate(0)
  const to = day.toISOString().slice(0, 10)
  return { from: to.slice(0, 7) + '-01', to }
}

const date = z.iso.date()
export function reportBounds({ from, to }: ReportPeriod) {
  if (!date.safeParse(from).success || !date.safeParse(to).success || from > to) {
    throw new Error('Selecciona un periodo válido. La fecha inicial debe ser anterior o igual a la final.')
  }
  return { start: Date.parse(operationalTime(from, '00:00')), end: Date.parse(operationalTime(to, '23:59')) + 60_000 }
}

export const reportStatus = {
  synced: 'Sincronizado', pending: 'Pendiente de confirmación', review: 'Requiere revisión', demo: 'Local de demostración',
} as const
export type ReportStatus = keyof typeof reportStatus
export const reportTitle = 'Informe interno de operación PTAP'
export const reportScope = 'Refleja los datos disponibles localmente al generarse. Puede omitir cambios remotos todavía no descargados.'
export const reportNotice = 'Documento interno generado por XIE. No constituye un certificado de calidad del agua ni un formato oficial de reporte.'

export type ReportReading = Pick<Measurement, 'parameterCode' | 'parameterLabel' | 'parameterVersion' | 'value' | 'unit' | 'productName' | 'samplingPoint'>
export type ReportRecord = Pick<Log, 'id' | 'recordedAt' | 'responsibleName' | 'maintenanceDescription' | 'notes' | 'version'> & {
  status: ReportStatus
  readings: ReportReading[]
}
export interface ReportStatistic extends Omit<ReportReading, 'value'> {
  count: number; minimum: number; maximum: number; average: number
}
export type PdfMode = 'summary' | 'detailed'

export function readingGroup(reading: Omit<ReportReading, 'value'>) {
  const { parameterCode, parameterLabel, parameterVersion, unit, productName, samplingPoint } = reading
  return JSON.stringify([parameterCode, parameterLabel, parameterVersion, unit, productName ?? '', samplingPoint ?? ''])
}

export function consolidatedReadings(records: ReportRecord[]) {
  const columns: { reading: ReportReading; occurrence: number }[] = []
  const indexes = new Map<string, number>()
  const rows = records.map(record => {
    const seen = new Map<string, number>()
    const values = new Map<number, number>()
    for (const reading of record.readings) {
      const group = readingGroup(reading)
      const occurrence = (seen.get(group) ?? 0) + 1
      seen.set(group, occurrence)
      const key = group + ':' + occurrence
      let index = indexes.get(key)
      if (index === undefined) {
        index = columns.length
        indexes.set(key, index)
        columns.push({ reading, occurrence })
      }
      values.set(index, reading.value)
    }
    return values
  })
  return { columns, rows }
}
export interface OperationReport {
  organization: string; aqueduct: string; plant: string; period: ReportPeriod; generatedAt: string
  demo: boolean; provisional: boolean; includePending: boolean
  counts: Record<ReportStatus, number>; excludedPending: number; excludedReviews: number; measurementCount: number
  records: ReportRecord[]; statistics: ReportStatistic[]
}

export function reportStatistics(records: ReportRecord[]): ReportStatistic[] {
  const groups = new Map<string, { metadata: Omit<ReportReading, 'value'>; values: number[] }>()
  for (const record of records) for (const reading of record.readings) {
    const { parameterCode, parameterLabel, parameterVersion, unit, productName, samplingPoint, value } = reading
    const key = readingGroup(reading)
    const group = groups.get(key)
    if (group) group.values.push(value)
    else groups.set(key, { metadata: { parameterCode, parameterLabel, parameterVersion, unit, productName, samplingPoint }, values: [value] })
  }
  return [...groups.values()].map(({ metadata, values }) => {
    const minimum = Math.min(...values), maximum = Math.max(...values)
    const scale = Math.max(Math.abs(minimum), Math.abs(maximum))
    // Scale finite inputs before adding them to avoid overflow.
    const average = scale === 0 ? 0 : values.reduce((sum, value) => sum + value / scale, 0) / values.length * scale
    return { ...metadata, count: values.length, minimum, maximum, average }
  })
}

export function reportFilename(report: OperationReport, extension: 'pdf' | 'xlsx', mode?: PdfMode) {
  const mark = report.demo ? '_DEMO' : report.provisional ? '_PROVISIONAL' : ''
  const kind = mode ? (mode === 'summary' ? '_RESUMIDO' : '_DETALLADO') : ''
  return 'XIE_Informe_PTAP_' + report.period.from + '_a_' + report.period.to + kind + mark + '.' + extension
}
