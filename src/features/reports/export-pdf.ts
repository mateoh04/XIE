import { jsPDF } from 'jspdf'
import { autoTable, type RowInput } from 'jspdf-autotable'
import { consolidatedReadings, readingGroup, reportNotice, reportStatus, reportTitle, type OperationReport, type PdfMode, type ReportReading } from '../../domain/operation-report'
import { formatTime } from '../../domain/time'
import { civilDate, literalText, reportCoverage, reportDate, reportNumber, reportSummary } from './export-details'

const formatNumber = new Intl.NumberFormat('es-CO', { maximumSignificantDigits: 17 })

export function exportPdf(report: OperationReport, mode: PdfMode = 'summary') {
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
      alternateRowStyles: { fillColor: '#f0f5f1' },
      columnStyles: labels[0] === 'Ref.' ? { 0: { cellWidth: 12, halign: 'right' } } : undefined,
      styles: { font: 'helvetica', fontSize: 9, cellPadding: 1.4, overflow: 'linebreak', valign: 'top' },
      rowPageBreak: 'avoid',
      head: [[{ content: title, colSpan: labels.length }], labels],
      body: body.length ? body : [[{ content: 'Sin datos para esta sección.', colSpan: labels.length }]],
    })
    next = doc.lastAutoTable.finalY + 4
  }
  const rows = report.records
  const coverage = reportCoverage(report)
  const summary = reportSummary(report)
  summary[3][1] = civilDate(report.period.from) + ' al ' + civilDate(report.period.to)
  summary[4][1] = reportDate(report.generatedAt)
  const visibleName = (reading: Omit<ReportReading, 'value'>) => literalText([reading.parameterLabel, reading.unit || 'Sin unidad',
    'v' + reading.parameterVersion, reading.productName, reading.samplingPoint].filter(Boolean).join(' · '))
  const related = new Map<string, Set<string>>()
  for (const reading of [...report.statistics, ...rows.flatMap(row => row.readings)]) {
    const title = visibleName(reading)
    if (!related.has(title)) related.set(title, new Set())
    related.get(title)?.add(readingGroup(reading))
  }
  const seriesName = (reading: Omit<ReportReading, 'value'>) => {
    const title = visibleName(reading)
    const keys = [...(related.get(title) ?? [])].sort()
    return keys.length > 1 ? title + ' · Serie ' + (keys.indexOf(readingGroup(reading)) + 1) : title
  }
  if (mode === 'summary') {
    const entries = new Map(summary)
    table('Resumen y alcance', ['Concepto', 'Detalle'], [
      ['Organización', report.organization], ['Acueducto / PTAP', report.aqueduct + ' / ' + report.plant],
      ['Periodo solicitado', String(entries.get('Periodo (America/Bogota)'))],
      ['Generación', reportDate(report.generatedAt) + ' · Bogotá'],
      ['Cobertura efectiva', coverage.from && coverage.to
        ? civilDate(coverage.from) + ' al ' + civilDate(coverage.to) + ' · Días con registros: ' + coverage.count : 'Sin operaciones incluidas'],
      ['Incluidos', report.records.length + ' operaciones · ' + report.measurementCount + ' mediciones'],
      ['Estado y exclusiones', 'Sincronizados: ' + report.counts.synced + ' · Pendientes: ' + report.counts.pending
        + ' · Locales: ' + report.counts.demo + ' · Revisión excluida: ' + report.excludedReviews + ' · Pendientes excluidos: ' + report.excludedPending],
      ['Alcance', String(entries.get('Alcance'))],
    ].map(row => row.map(literalText)))
    const consolidated = consolidatedReadings(rows)
    const headings = consolidated.columns.map(({ reading, occurrence }) =>
      seriesName(reading) + (occurrence > 1 ? ' · Lectura ' + occurrence : ''))
    const compact = headings.length <= 5 && headings.every(heading => heading.length <= 110)
    table('Bitácora consolidada', ['Ref.', 'Fecha de operación', 'Responsable', 'Estado', ...(compact ? headings : ['Mediciones históricas'])],
      rows.map((row, index) => [
        String(index + 1), formatTime(row.recordedAt), literalText(row.responsibleName), reportStatus[row.status],
        ...(compact ? headings.map((_, col) => {
          const value = consolidated.rows[index].get(col)
          return value === undefined ? '' : formatNumber.format(value)
        }) : [[...consolidated.rows[index]].map(([col, value]) => headings[col] + ': ' + formatNumber.format(value)).join('\n')]),
      ]))
    if (coverage.from && coverage.to) {
      const chartGroups = headings.flatMap((title, col) => {
        const points = consolidated.rows.flatMap((row, index) => {
          const value = row.get(col)
          return value === undefined ? [] : [{ index, value }]
        })
        return points.length < 3 ? [] : [{ title, points }]
      }).slice(0, 3)
      for (const { title, points } of chartGroups) {
        const values = points.map(point => point.value)
        const scale = Math.max(...values.map(Math.abs)) || 1
        const low = Math.min(...values) / scale, high = Math.max(...values) / scale
        doc.setTextColor('#202B30').setFontSize(9)
        const heading: string[] = doc.splitTextToSize(title, 267)
        // Un título extenso permanece completo en las tablas.
        if (heading.length > 2) continue
        if (next + 37 + heading.length * 4 > 192) { doc.addPage(); next = 27 }
        doc.text(heading, 12, next)
        const top = next + 4 + heading.length * 4
        doc.setDrawColor('#d7dfd9').line(36, top + 11, 280, top + 11)
        doc.setDrawColor('#557363').line(36, top, 36, top + 22).line(36, top + 22, 280, top + 22)
        doc.text(reportNumber(high * scale), 33, top + 2, { align: 'right' })
        if (low !== high) doc.text(reportNumber(low * scale), 33, top + 22, { align: 'right' })
        doc.setFillColor('#174F68')
        for (const point of points) doc.circle(36 + 244 * point.index / Math.max(rows.length - 1, 1),
          top + (high === low ? 11 : 22 * (high - point.value / scale) / (high - low)), 1.25, 'F')
        doc.setFontSize(8).text('Orden de operación (ref. 1 a ' + rows.length + ') · ' + coverage.from + ' a ' + coverage.to, 36, top + 28)
        next = top + 36
      }
    }
  } else {
    table('Resumen y alcance', ['Concepto', 'Detalle'], summary.map(([label, value]) =>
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
  }
  table('Estadísticas descriptivas', [mode === 'summary' ? 'Serie histórica' : 'Parámetro / código', 'Versión', 'Unidad', 'Producto', 'Punto', 'Lecturas', 'Mínimo', 'Máximo', 'Promedio'],
    report.statistics.map(group => [
      mode === 'summary' ? seriesName(group) : literalText(group.parameterLabel + ' / ' + group.parameterCode),
      String(group.parameterVersion), literalText(group.unit),
      literalText(group.productName ?? ''), literalText(group.samplingPoint ?? ''), String(group.count),
      reportNumber(group.minimum), reportNumber(group.maximum), reportNumber(group.average),
    ]))
  table('Observaciones y mantenimiento', ['Ref.', 'Mantenimiento', 'Observaciones'],
    rows.flatMap((row, index) => row.notes || row.maintenanceDescription
      ? [[String(index + 1), literalText(row.maintenanceDescription), literalText(row.notes)]] : []))
  const pages = doc.getNumberOfPages()
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page)
    doc.setFillColor('#163F35').rect(0, 0, 297, 22, 'F')
    doc.setTextColor('#ffffff').setFontSize(15).text('XIE  |  ' + reportTitle, 12, 11)
    doc.setFontSize(8).text(mode === 'summary' ? 'Informe resumido' : 'Informe detallado', 12, 17)
    const mark = report.demo ? 'DEMO · Datos ficticios' : report.provisional ? 'PROVISIONAL' : ''
    if (mark) doc.setFontSize(10).text(mark, 285, 13, { align: 'right' })
    doc.setTextColor('#202B30').setFontSize(7).text(reportNotice, 12, 201)
    doc.text(page + ' / ' + pages, 285, 201, { align: 'right' })
  }
  return doc.output('arraybuffer')
}
