import { localTime, timeZone } from '../../domain/time'
import { reportNotice, reportScope, type OperationReport } from '../../domain/operation-report'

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
