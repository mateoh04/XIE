import { jsPDF } from 'jspdf'
import { autoTable, type RowInput } from 'jspdf-autotable'
import { reportNotice, reportStatus, reportTitle, type OperationReport } from '../../domain/operation-report'
import { formatTime } from '../../domain/time'
import { literalText, reportSummary } from './export-details'

const formatNumber = new Intl.NumberFormat('es-CO', { maximumSignificantDigits: 17 })

export function exportPdf(report: OperationReport) {
  const doc = new jsPDF({ orientation: 'landscape', format: 'a4', compress: true }) as jsPDF & {
    lastAutoTable: { finalY: number }
  }
  doc.setProperties({ title: reportTitle, creator: 'XIE' })
  let next = 30
  const table = (title: string, labels: string[], body: RowInput[]) => {
    autoTable(doc, {
      startY: next, margin: { top: 27, bottom: 17, left: 12, right: 12 },
      theme: 'grid', showHead: 'everyPage',
      headStyles: { fillColor: '#163F35', textColor: '#ffffff' },
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2, overflow: 'linebreak', valign: 'top' },
      head: [[{ content: title, colSpan: labels.length }], labels],
      body: body.length ? body : [[{ content: 'Sin datos para esta sección.', colSpan: labels.length }]],
    })
    next = doc.lastAutoTable.finalY + 6
  }
  const rows = report.records
  table('Resumen y alcance', ['Concepto', 'Detalle'], reportSummary(report).map(([label, value]) =>
    [label, typeof value === 'number' ? formatNumber.format(value) : literalText(value)]))
  table('Registros operativos', ['Ref.', 'Identificador del registro', 'Fecha de operación', 'Responsable', 'Versión', 'Estado'],
    rows.map((row, index) => [String(index + 1), row.id, formatTime(row.recordedAt), literalText(row.responsibleName),
      String(row.version), reportStatus[row.status]]))
  table('Mediciones', ['Ref.', 'Parámetro histórico', 'Código', 'Versión', 'Valor', 'Unidad', 'Producto', 'Punto de muestreo'],
    rows.flatMap((row, index) => row.readings.map(reading => [
      String(index + 1), literalText(reading.parameterLabel), literalText(reading.parameterCode), String(reading.parameterVersion),
      formatNumber.format(reading.value), literalText(reading.unit), literalText(reading.productName ?? ''),
      literalText(reading.samplingPoint ?? ''),
    ])))
  table('Estadísticas descriptivas', ['Parámetro / código', 'Versión', 'Unidad', 'Producto', 'Punto', 'Lecturas', 'Mínimo', 'Máximo', 'Promedio'],
    report.statistics.map(group => [
      literalText(group.parameterLabel + ' / ' + group.parameterCode), String(group.parameterVersion), literalText(group.unit),
      literalText(group.productName ?? ''), literalText(group.samplingPoint ?? ''), String(group.count),
      formatNumber.format(group.minimum), formatNumber.format(group.maximum), formatNumber.format(group.average),
    ]))
  table('Observaciones y mantenimiento', ['Ref.', 'Mantenimiento', 'Observaciones'],
    rows.flatMap((row, index) => row.notes || row.maintenanceDescription
      ? [[String(index + 1), literalText(row.maintenanceDescription), literalText(row.notes)]] : []))
  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page)
    doc.setFillColor('#163F35').rect(0, 0, 297, 22, 'F')
    doc.setTextColor('#ffffff').setFontSize(15).text('XIE  |  ' + reportTitle, 12, 13)
    const mark = report.demo ? 'DEMO · Datos ficticios' : report.provisional ? 'PROVISIONAL' : ''
    if (mark) doc.setFontSize(10).text(mark, 285, 13, { align: 'right' })
    doc.setTextColor('#202B30').setFontSize(7).text(reportNotice, 12, 201)
    doc.text(page + ' / ' + pages, 285, 201, { align: 'right' })
  }
  return doc.output('arraybuffer')
}
