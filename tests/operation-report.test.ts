// @vitest-environment node
import ExcelJS from 'exceljs'
import { expect, test } from 'vitest'
import type { ReportRecord, OperationReport } from '../src/domain/operation-report'
import { reportBounds, reportFilename, reportPeriod, reportStatistics } from '../src/domain/operation-report'
import { exportExcel } from '../src/features/reports/export-excel'
import { exportPdf } from '../src/features/reports/export-pdf'
import { XieDatabase } from '../src/infrastructure/database'
import { readOperationReport } from '../src/infrastructure/report-repository'
import { provision } from '../src/infrastructure/vault'
import { saveLog } from '../src/infrastructure/repository'
import { pendingByVersion, preserveReview } from '../src/infrastructure/sync-reconciliation'
import { pdfContent, pdfPageStreams } from './pdf-content'
import { reportNumber } from '../src/features/reports/export-details'

const period = { from: '2026-12-01', to: '2026-12-31' }
const measurement = { parameterCode: 'flow', parameterLabel: 'Caudal histórico', parameterVersion: 1, unit: 'L/s', value: 0 }
const example: ReportRecord = {
  id: 'd3e00000-0000-4000-8000-000000000099', recordedAt: '2026-12-01T05:30:12.345Z',
  responsibleName: '=HYPERLINK("https://example.invalid","ficticio")', notes: '+Texto literal', maintenanceDescription: '',
  version: 2, status: 'demo', readings: [measurement],
}
function exampleReport(records = [example]): OperationReport {
  return {
    organization: 'Organización ficticia', aqueduct: 'Acueducto ficticio', plant: 'PTAP ficticia', period,
    generatedAt: '2026-12-01T06:00:00.000Z', demo: true, provisional: true, includePending: false,
    counts: { demo: records.length, synced: 0, pending: 0, review: 0 }, excludedPending: 0, excludedReviews: 0,
    records, measurementCount: records.reduce((sum, record) => sum + record.readings.length, 0),
    statistics: reportStatistics(records),
  }
}

test('incluye días completos en Bogotá y calcula atajos entre años y meses', () => {
  const bounds = reportBounds(period)
  expect(new Date(bounds.start).toISOString()).toBe('2026-12-01T05:00:00.000Z')
  expect(new Date(bounds.end).toISOString()).toBe('2027-01-01T05:00:00.000Z')
  const now = new Date('2027-01-01T04:59:00Z')
  expect(reportPeriod('today', now)).toEqual({ from: '2026-12-31', to: '2026-12-31' })
  expect(reportPeriod('week', new Date('2027-01-01T05:00Z'))).toEqual({ from: '2026-12-26', to: '2027-01-01' })
  expect(reportPeriod('previous', new Date('2027-01-01T05:00Z'))).toEqual(period)
  expect(reportPeriod('month', new Date('2028-02-03T05:00Z'))).toEqual({ from: '2028-02-01', to: '2028-02-29' })
  expect(() => reportBounds({ from: '2026-02-29', to: '2026-03-01' })).toThrow(/periodo válido/)
  expect(() => reportBounds({ from: period.to, to: period.from })).toThrow(/periodo válido/)
})

test('respeta ceros, ausencias y diferencias de unidad, versión, producto o punto', () => {
  const distinct = [
    { ...measurement, value: 6 }, { ...measurement, unit: 'm³/h' }, { ...measurement, parameterVersion: 2 },
    { ...measurement, productName: 'Otro' }, { ...measurement, samplingPoint: 'Otro' },
  ]
  const stats = reportStatistics([example, { ...example, readings: [] }, { ...example, readings: distinct }])
  expect(stats).toHaveLength(5)
  expect(stats[0]).toMatchObject({ count: 2, minimum: 0, maximum: 6, average: 3 })
})

function catalogFixture(demo: boolean) {
  const organization = { id: crypto.randomUUID(), name: demo ? 'Demo' : 'Organización ficticia A', isDemo: demo }
  const aqueduct = { id: crypto.randomUUID(), organizationId: organization.id, name: 'Acueducto A', location: '' }
  const plant = { id: crypto.randomUUID(), aqueductId: aqueduct.id, name: 'PTAP A' }
  const scope = { organizationId: organization.id, aqueductId: aqueduct.id, plantId: plant.id }
  const input = { ...scope, date: period.from, time: '00:00', responsibleName: 'Persona ficticia', notes: '', maintenanceDescription: '', readings: {} }
  return { organization, aqueduct, plant, scope, input }
}

test('el informe demo lee sus instantes exactos y excluye registros ajenos y borradores', async () => {
  const db = new XieDatabase('reporte-demo-' + crypto.randomUUID())
  try {
    const f = catalogFixture(true)
    await db.organizations.add(f.organization)
    await db.aqueducts.add(f.aqueduct)
    await db.plants.add(f.plant)
    const workspace = { database: db, commit: <T>(fn: () => Promise<T>) => fn() }
    for (const [recordedAt, organizationId] of [
      ['2026-12-01T04:59:59.999Z', f.scope.organizationId],
      ['2026-12-01T05:00:00+00:00', f.scope.organizationId],
      ['2027-01-01T04:59:59.999Z', f.scope.organizationId],
      ['2027-01-01T05:00:00Z', f.scope.organizationId],
      ['2026-12-01T05:10:00Z', crypto.randomUUID()],
    ]) await db.operationLogs.add({ ...f.scope, id: crypto.randomUUID(), organizationId, recordedAt,
      createdAt: '2028-01-01T00:00:00Z', updatedAt: recordedAt, version: 1,
      responsibleName: 'Operador ficticio', notes: '', maintenanceDescription: '', seeded: true })
    await db.drafts.add({ id: 'draft', input: f.input, reason: '', parameterSignature: '' })
    const result = await readOperationReport(workspace, f.scope, period, false)
    expect(result.records.map(record => record.recordedAt)).toEqual(['2026-12-01T05:00:00+00:00', '2027-01-01T04:59:59.999Z'])
    expect(result).toMatchObject({ demo: true, counts: { demo: 2, synced: 0 }, measurementCount: 0, statistics: [] })
    expect((await readOperationReport(workspace, f.scope, { from: '2020-01-01', to: '2020-01-01' }, false)).records).toEqual([])
    await expect(readOperationReport(workspace, { ...f.scope, organizationId: crypto.randomUUID() }, period, false)).rejects.toThrow(/catálogo/)
  } finally { await db.delete() }
})

test('la bóveda omite conflictos y pendientes por defecto sin mutar el estado', async () => {
  const f = catalogFixture(false)
  const actor = { userId: crypto.randomUUID(), organizationId: f.organization.id }
  const vault = await provision(actor, {
    organization: f.organization, aqueducts: [f.aqueduct], plants: [f.plant], parameters: [], verifiedAt: Date.now(),
  }, 'Frase ficticia para informes', 7, 10)
  const db = vault.database
  try {
    const [confirmed, pending, conflict] = await vault.commit(async () => {
      const confirmed = await saveLog(db, f.input, { actorId: actor.userId })
      const pending = await saveLog(db, { ...f.input, responsibleName: 'Pendiente ficticio' }, { actorId: actor.userId })
      const conflict = await saveLog(db, { ...f.input, responsibleName: 'Conflicto ficticio' }, { actorId: actor.userId })
      await db.outbox.where('entityId').equals(confirmed.id).delete()
      await db.syncRecords.put({ entityId: confirmed.id, confirmedVersion: 1 })
      await preserveReview(db, await pendingByVersion(db, conflict.id), 'divergence')
      await db.metadata.put({ key: 'sync:cursor', value: '9' })
      return [confirmed, pending, conflict]
    })
    const defaultReport = await readOperationReport(vault, f.scope, period, false)
    expect(defaultReport.records.map(record => record.id)).toEqual([confirmed.id])
    expect(defaultReport).toMatchObject({ counts: { synced: 1, pending: 1, review: 1, demo: 0 }, excludedReviews: 1, excludedPending: 1 })
    const provisional = await readOperationReport(vault, f.scope, period, true)
    expect(provisional.records.map(record => record.id)).toEqual(expect.arrayContaining([confirmed.id, pending.id]))
    expect(provisional.records.map(record => record.id)).not.toContain(conflict.id)
    expect(provisional.provisional).toBe(true)
    expect(reportFilename(provisional, 'xlsx')).toBe('XIE_Informe_PTAP_2026-12-01_a_2026-12-31_PROVISIONAL.xlsx')
    expect(JSON.stringify(provisional)).not.toContain(actor.userId)
    expect(await db.outbox.count()).toBe(2)
    expect(await db.logRevisions.count()).toBe(3)
    expect((await db.metadata.get('sync:cursor'))?.value).toBe('9')
    await expect(readOperationReport(vault, { ...f.scope, organizationId: crypto.randomUUID() }, period, true)).rejects.toThrow(/autorizado/)
  } finally { vault.close() }
  await expect(readOperationReport(vault, f.scope, period, true)).rejects.toThrow(/autorizado/)
})

test('genera PDF legible y multipágina con referencias y encabezados', () => {
  const records = Array.from({ length: 100 }, (_, index) => ({
    ...example, id: 'Identificador-de-prueba-' + index, notes: 'Observación ficticia '.repeat(index === 0 ? 1000 : 2),
  }))
  const bytes = Buffer.from(exportPdf(exampleReport(records), 'detailed'))
  const pdf = bytes.toString('latin1')
  const content = pdfContent(bytes)
  expect(pdf).toMatch(/^%PDF-1\.[0-9]/)
  expect(pdf).toMatch(/startxref\s+\d+\s+%%EOF/)
  expect(pdf.match(/\/Type \/Page\b/g)?.length).toBeGreaterThan(3)
  expect(content.match(/Informe interno de operaci.n PTAP/g)?.length).toBeGreaterThan(3)
  expect(content).toContain('Identificador-de-prueba-99')
  expect(content).toContain('Caudal hist')
  const recordPages = pdfPageStreams(bytes).filter(page => page.includes('Registros operativos'))
  expect(recordPages.length).toBeGreaterThan(1)
  expect(recordPages.every(page => page.includes('Identificador-de-prueba-'))).toBe(true)
  expect(pdf).not.toContain('/JavaScript')
})

test('Excel contiene cinco hojas, números, ausencias, columnas históricas y texto literal', async () => {
  const buffer = await exportExcel(exampleReport([example, { ...example, id: 'segundo', readings: [
    { ...measurement, unit: 'm³/h', parameterVersion: 2, value: 6 },
  ] }]))
  expect(new Uint8Array(buffer).slice(0, 4)).toEqual(new Uint8Array([80, 75, 3, 4]))
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(buffer)
  expect(workbook.worksheets.map(sheet => sheet.name)).toEqual(['Resumen', 'Registros', 'Mediciones', 'Estadísticas', 'Bitácora consolidada'])
  const records = workbook.getWorksheet('Registros')!
  expect(records.getCell('A2').value).toBe(example.id)
  expect(records.getCell('B2').value).toBe('2026-12-01T00:30:12.345-05:00')
  expect(records.getCell('C2').value).toBe(example.responsibleName)
  expect(records.getCell('C2').type).toBe(ExcelJS.ValueType.String)
  expect(records.getCell('F2').value).toBe('+Texto literal')
  expect(records.views[0].state).toBe('frozen')
  expect(records.autoFilter).toBeTruthy()
  const readings = workbook.getWorksheet('Mediciones')!
  expect(readings.getCell('A2').value).toBe(example.id)
  expect(readings.getCell('E2').value).toBe(0)
  expect(readings.getCell('E2').type).toBe(ExcelJS.ValueType.Number)
  const consolidated = workbook.getWorksheet('Bitácora consolidada')!
  expect(consolidated.getCell('D1').value).toMatch(/L\/s.*v1/)
  expect(consolidated.getCell('E1').value).toMatch(/m³\/h.*v2/)
  expect(consolidated.getCell('D2').value).toBe(0)
  expect(consolidated.getCell('E2').value).toBeNull()
  expect(consolidated.getCell('D3').value).toBeNull()
  expect(consolidated.getCell('E3').value).toBe(6)
})

test('resume nueve operaciones con cobertura, gráfica, ceros y menos páginas', () => {
  const records = Array.from({ length: 9 }, (_, index) => ({
    ...example, id: 'registro-ficticio-' + index, responsibleName: 'Gestor ficticio',
    readings: [{ ...measurement, value: index }],
  }))
  const report = { ...exampleReport(records), demo: false, provisional: true }
  const summary = Buffer.from(exportPdf(report))
  const detailed = Buffer.from(exportPdf(report, 'detailed'))
  const pages = (bytes: Buffer) => bytes.toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0
  const content = pdfContent(summary)
  expect(content).toContain('PROVISIONAL')
  expect(content).toContain('Cobertura efectiva')
  expect(content).toContain('Orden de operaci')
  expect(content).not.toContain(records[0].id)
  expect(pdfContent(detailed)).toContain(records[0].id)
  expect(pages(summary)).toBeLessThan(pages(detailed))
  expect(reportNumber(7.1666666666)).toBe('7,17')
  expect(reportNumber(0.0001)).not.toBe('0')
  if (process.env.XIE_REPORT_BENCHMARK === '1') console.info({ summarizedPages: pages(summary), detailedPages: pages(detailed) })
})

test('distingue series con el mismo nombre sin exponer los códigos en el PDF resumido', () => {
  const codes = ['p_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'p_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb']
  const report = exampleReport(codes.map((parameterCode, index) => ({ ...example, id: 'ficticio-' + index,
    readings: [{ ...measurement, parameterCode }] })))
  const summary = pdfContent(Buffer.from(exportPdf(report)))
  const detailed = pdfContent(Buffer.from(exportPdf(report, 'detailed')))
  expect(summary).toContain('Serie 1')
  expect(summary).toContain('Serie 2')
  for (const code of codes) {
    expect(summary).not.toContain(code)
    expect(detailed).toContain(code)
  }
})

test.each([40, 300])('genera archivos para %i registros con cinco lecturas por registro', async count => {
  const report = exampleReport(Array.from({ length: count }, (_, index) => ({
    ...example, id: 'registro-ficticio-' + index, responsibleName: 'Responsable de prueba',
    notes: 'Verificación ficticia de operación. Observación de prueba para medir el informe.',
    readings: ['Caudal', 'pH', 'Turbiedad', 'Cloro residual libre', 'Dosificación'].map((label, reading) => ({
      ...measurement, parameterCode: 'param' + reading, parameterLabel: label,
      unit: ['L/s', '', 'UNT', 'mg/L', 'mg/L'][reading], value: (index + reading) / 10,
    })),
  })))
  const start = performance.now()
  const pdf = exportPdf(report)
  const pdfEnd = performance.now()
  const excel = await exportExcel(report)
  const excelEnd = performance.now()
  const pages = Buffer.from(pdf).toString('latin1').match(/\/Type \/Page\b/g)?.length ?? 0
  expect(pages).toBeGreaterThan(1)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(excel)
  expect(workbook.getWorksheet('Registros')!.actualRowCount).toBe(count + 1)
  expect(workbook.getWorksheet('Mediciones')!.actualRowCount).toBe(count * 5 + 1)
  if (process.env.XIE_REPORT_BENCHMARK === '1') console.info({
    records: count, measurements: count * 5, pages,
    pdfMs: Math.round(pdfEnd - start), excelMs: Math.round(excelEnd - pdfEnd),
    pdfBytes: pdf.byteLength, excelBytes: excel.byteLength,
  })
}, 30_000)
