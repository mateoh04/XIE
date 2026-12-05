import { localTime, timeZone } from '../../domain/time'
import { reportNotice, reportScope, type OperationReport, type ReportReading } from '../../domain/operation-report'

const dayText = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeZone })
const instantText = new Intl.DateTimeFormat('es-CO', { dateStyle: 'long', timeStyle: 'short', timeZone })
const rounded = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 })
const small = new Intl.NumberFormat('es-CO', { notation: 'scientific', maximumFractionDigits: 2 })
export const reportNumber = (value: number) => (value !== 0 && Math.abs(value) < 0.01 ? small : rounded).format(value)
export const reportDate = (value: string) => instantText.format(new Date(value))
export const civilDate = (value: string) => dayText.format(new Date(value + 'T12:00:00Z'))
export function reportCoverage(report: OperationReport) {
  const days = [...new Set(report.records.map(record => localTime(new Date(record.recordedAt)).slice(0, 10)))].sort()
  return { count: days.length, from: days[0], to: days.at(-1) }
}
export function readingHeading({ reading, occurrence }: { reading: ReportReading; occurrence: number }) {
  return [reading.parameterLabel, reading.parameterCode, reading.unit, 'v' + reading.parameterVersion,
    reading.productName, reading.samplingPoint, occurrence > 1 ? 'Lectura ' + occurrence : undefined].filter(Boolean).join(' · ')
}

const offset = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' })
export function reportTimestamp(value: string) {
  const date = new Date(value)
  const timezone = offset.formatToParts(date).find(part => part.type === 'timeZoneName')?.value.replace('GMT', '')
  return localTime(date) + date.toISOString().slice(16, 23) + (timezone || '+00:00')
}

export function reportSummary(report: OperationReport): [string, string | number][] {
  return [
    ['Organización', report.organization], ['Acueducto', report.aqueduct], ['PTAP', report.plant],
    ['Periodo (America/Bogota)', report.period.from + ' a ' + report.period.to],
    ['Generado (America/Bogota)', reportTimestamp(report.generatedAt)],
    ['Estado', report.demo ? 'DEMO · Datos ficticios · Provisional' : report.provisional ? 'PROVISIONAL' : 'Registros confirmados'],
    ['Registros incluidos', report.records.length], ['Mediciones incluidas', report.measurementCount],
    ['Sincronizados en el periodo', report.counts.synced], ['Pendientes en el periodo', report.counts.pending],
    ['Requieren revisión en el periodo', report.counts.review], ['Locales de demostración', report.counts.demo],
    ['Excluidos por revisión', report.excludedReviews], ['Pendientes excluidos', report.excludedPending],
    ['Alcance', reportScope], ['Nota', reportNotice],
  ]
}

export const literalText = (value: string) => value.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
