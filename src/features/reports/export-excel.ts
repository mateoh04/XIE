import ExcelJS from 'exceljs'
import { consolidatedReadings, reportStatus, reportTitle, type OperationReport } from '../../domain/operation-report'
import { literalText, readingHeading, reportSummary, reportTimestamp } from './export-details'

export async function exportExcel(report: OperationReport): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'XIE'
  workbook.created = new Date(report.generatedAt)

  const addSheet = (name: string, headings: [string, number][], rows: (string | number)[][]) => {
    const sheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
    sheet.columns = headings.map(([header, width]) => ({ header, width }))
    for (const row of rows) sheet.addRow(row.map(value => typeof value === 'string' ? literalText(value) : value))
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: sheet.rowCount, column: headings.length } }
    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF163F35' } }
    sheet.eachRow((row, index) => {
      row.alignment = { vertical: 'top', wrapText: true }
      if (index > 1) row.eachCell(cell => {
        if (typeof cell.value === 'string') cell.numFmt = '@'
      })
    })
  }
  addSheet('Resumen', [['Concepto', 37], ['Detalle', 90]], [['Informe', reportTitle], ...reportSummary(report)])
  addSheet('Registros', [['Identificador', 40], ['Fecha Bogotá', 33], ['Responsable', 28], ['Planta', 28],
    ['Mantenimiento', 42], ['Observaciones', 42], ['Versión', 12], ['Estado', 29]],
  report.records.map(record => [record.id, reportTimestamp(record.recordedAt), record.responsibleName, report.plant,
    record.maintenanceDescription, record.notes, record.version, reportStatus[record.status]]))
  addSheet('Mediciones', [['Identificador del registro', 40], ['Fecha Bogotá', 33], ['Código', 19], ['Etiqueta histórica', 26],
    ['Valor', 15], ['Unidad', 12], ['Versión parámetro', 20], ['Producto', 24], ['Punto de muestreo', 26], ['Estado', 29]],
  report.records.flatMap(record => record.readings.map(reading => [
    record.id, reportTimestamp(record.recordedAt), reading.parameterCode, reading.parameterLabel, reading.value,
    reading.unit, reading.parameterVersion, reading.productName ?? '', reading.samplingPoint ?? '', reportStatus[record.status],
  ])))
  addSheet('Estadísticas', [['Código', 19], ['Etiqueta histórica', 29], ['Unidad', 13], ['Versión', 12], ['Producto', 24],
    ['Punto de muestreo', 26], ['Lecturas', 12], ['Mínimo', 16], ['Máximo', 16], ['Promedio', 16]],
  report.statistics.map(group => [group.parameterCode, group.parameterLabel, group.unit, group.parameterVersion,
    group.productName ?? '', group.samplingPoint ?? '', group.count, group.minimum, group.maximum, group.average]))
  const { columns, rows } = consolidatedReadings(report.records)
  addSheet('Bitácora consolidada', [
    ['Identificador', 40], ['Fecha Bogotá', 33], ['Responsable', 28],
    ...columns.map((column): [string, number] => [readingHeading(column), 28]),
    ['Mantenimiento', 42], ['Observaciones', 42], ['Versión', 12], ['Estado', 29],
  ], report.records.map((record, index) => {
    const row: (string | number)[] = [record.id, reportTimestamp(record.recordedAt), record.responsibleName]
    for (const [column, value] of rows[index]) row[3 + column] = value
    row[3 + columns.length] = record.maintenanceDescription
    row.push(record.notes, record.version, reportStatus[record.status])
    return row
  }))
  return new Uint8Array(await workbook.xlsx.writeBuffer()).buffer
}
