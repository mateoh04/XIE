import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { XieDatabase } from '../src/infrastructure/database'
import { initialize } from '../src/infrastructure/seed'
import { activeParameters, dashboardCounts, filterHistory, getRecord, logsForPlant, parameterSignature, saveLog } from '../src/infrastructure/repository'
import { parseDecimal, validateLog, type LogInput } from '../src/domain/validation'
import { RecordValues } from '../src/features/RecordPage'
import type { Parameter } from '../src/domain/models'
import { classifyStorageError } from '../src/infrastructure/storage-diagnostics'
import { localTime, operationalTime, sameOperationalInstant } from '../src/domain/time'

let db: XieDatabase
let input: LogInput
let flow: Parameter
let dosage: Parameter

beforeEach(async () => {
  db = new XieDatabase('test-' + randomUUID())
  await initialize(db)
  const [organization] = await db.organizations.toArray()
  const [aqueduct] = await db.aqueducts.toArray()
  const [plant] = await db.plants.toArray()
  const parameters = await db.plantParameters.toArray()
  flow = parameters.find(item => item.code === 'flow')!
  dosage = parameters.find(item => item.code === 'dosage')!
  input = { organizationId: organization.id, aqueductId: aqueduct.id, plantId: plant.id, date: '2025-03-10', time: '18:30',
    responsibleName: 'Operador ficticio alfa', notes: 'Lavado de filtros', maintenanceDescription: '',
    readings: { [flow.id]: { value: '0' } } }
})
afterEach(async () => { cleanup(); await db.delete() })

describe('validación operativa', () => {
  it('conserva segundos y fracciones al corregir solo una medición y distingue un cambio real', async () => {
    const log = await saveLog(db, input)
    const recordedAt = '2025-03-10T23:30:47.123456Z'
    await db.operationLogs.update(log.id, { recordedAt })
    const [date, time] = localTime(new Date(recordedAt)).split('T')
    expect(operationalTime(date, time)).toBe('2025-03-10T23:30:00.000Z')
    const correction = (version: number) => ({ id: log.id, expectedVersion: version, reason: 'Corrección ficticia' })
    const first = await saveLog(db, { ...input, date, time, readings: { [flow.id]: { value: '2' } } }, { correction: correction(1) })
    expect(first.recordedAt).toBe(recordedAt)
    expect(sameOperationalInstant(first.recordedAt, '2025-03-10T18:30:47.123456-05:00')).toBe(true)
    expect(sameOperationalInstant(first.recordedAt, '2025-03-10T23:30:47.123457Z')).toBe(false)
    const second = await saveLog(db, { ...input, date, time: '18:31' }, { correction: correction(2) })
    expect(second.recordedAt).toBe('2025-03-10T23:31:00.000Z')
    expect(sameOperationalInstant(first.recordedAt, second.recordedAt)).toBe(false)
  })

  it('aplica la política original descargada sin reinterpretar la unidad histórica', async () => {
    const created = await saveLog(db, input)
    await db.operationLogs.update(created.id, { originalRequiredParameterIds: [flow.id] })
    await db.plantParameters.update(flow.id, { active: false, unit: 'm³/h', version: 2 })
    await db.plantParameters.update(dosage.id, { required: true })
    const correction = { id: created.id, expectedVersion: 1, reason: 'Corrección ficticia' }
    await expect(saveLog(db, { ...input, readings: {} }, { correction })).rejects.toMatchObject({ code: 'FORM_READING_VALIDATION' })
    await saveLog(db, input, { correction })
    expect((await getRecord(created.id, db))?.measurements).toMatchObject([{ unit: 'L/s', parameterVersion: 1, value: 0 }])
  })

  it('distingue validación general, lecturas y transporte sin exponer valores ni claves dinámicas', async () => {
    const capture = async (operation: Promise<unknown>) => {
      const error = await operation.catch(classifyStorageError)
      return error
    }
    const privateKey = randomUUID()
    const privateValue = 'texto que no debe aparecer'
    const general = await capture(saveLog(db, {
      ...input, date: privateValue, time: '', readings: { [privateKey]: { value: 17 as unknown as string } },
    }))
    expect(general).toEqual({
      name: 'StorageFault', code: 'FORM_LOG_VALIDATION', cause: 'Error', issues: [
        { path: ['date'], code: 'invalid_format' }, { path: ['time'], code: 'invalid_format' },
        { path: ['readings', '*', 'value'], code: 'invalid_type' },
      ],
    })
    await db.plantParameters.update(flow.id, { required: true })
    expect(await capture(saveLog(db, { ...input, readings: {} }))).toEqual({
      name: 'StorageFault', code: 'FORM_READING_VALIDATION', cause: 'Error',
    })
    expect(await capture(saveLog(db, { ...input, responsibleName: privateValue.repeat(20) }, { actorId: randomUUID() })))
      .toEqual({ name: 'StorageFault', code: 'FORM_TRANSPORT_VALIDATION', cause: 'Error', issues: [
        { path: ['record', 'responsibleName'], code: 'too_big' },
      ] })
    expect(await db.outbox.count()).toBe(0)
  })

  it('acepta coma decimal, cero y omisión sin confundirlos', () => {
    expect(parseDecimal(' 1,275 ')).toBe(1.275)
    expect(parseDecimal('0')).toBe(0)
    expect(parseDecimal('')).toBeUndefined()
    expect(parseDecimal('  ')).toBeUndefined()
    expect(validateLog(input).recordedAt).toBe('2025-03-10T23:30:00.000Z')
  })

  it.each(['2,5.1', 'Infinity', 'NaN', '1e3', '9'.repeat(400)])('rechaza números inválidos: %s', value => {
    expect(() => parseDecimal(value)).toThrow()
  })

  it('rechaza fechas, responsables y relaciones inválidas', async () => {
    expect(() => validateLog({ ...input, date: '2025-02-30' })).toThrow()
    expect(() => validateLog({ ...input, responsibleName: ' ' })).toThrow()
    const other = randomUUID()
    await db.organizations.add({ id: other, name: 'Otra organización ficticia', isDemo: true })
    await expect(saveLog(db, { ...input, organizationId: other })).rejects.toThrow(/no corresponden/)
    const otherAqueduct = randomUUID()
    await db.aqueducts.add({ id: otherAqueduct, organizationId: input.organizationId, name: 'Otro', location: 'Demo' })
    await expect(saveLog(db, { ...input, aqueductId: otherAqueduct })).rejects.toThrow(/no corresponden/)
  })

  it('exige parámetros configurados y el producto cuando la dosis es cero', async () => {
    await db.plantParameters.update(flow.id, { required: true })
    await expect(saveLog(db, { ...input, readings: {} })).rejects.toThrow(/Caudal/)
    await expect(saveLog(db, { ...input, readings: { ...input.readings, [dosage.id]: { value: '0' } } }))
      .rejects.toThrow(/producto/i)
    await expect(saveLog(db, { ...input, readings: { ...input.readings, [dosage.id]: { value: '0', productName: 'Demo' } } }))
      .resolves.toMatchObject({ version: 1 })
  })
})

describe('persistencia local', () => {
  it('inicializa una vez, incluso en llamadas concurrentes', async () => {
    await Promise.all([initialize(db), initialize(db)])
    expect(await db.organizations.count()).toBe(1)
    expect(await db.operationLogs.count()).toBe(3)
    expect(await db.outbox.count()).toBe(0)
  })

  it('crea el agregado, revisión y outbox con UUID y omite parámetros vacíos', async () => {
    const log = await saveLog(db, input)
    const record = await getRecord(log.id, db)
    const [operation] = await db.outbox.toArray()
    const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
    expect(log.id).toMatch(uuid)
    expect(record?.measurements).toMatchObject([{ id: expect.stringMatching(uuid), value: 0, unit: 'L/s', parameterVersion: 1 }])
    expect(record?.revisions).toMatchObject([{ id: expect.stringMatching(uuid), version: 1 }])
    expect(operation).toMatchObject({ operationId: expect.stringMatching(uuid), entityId: log.id, baseVersion: 0, targetVersion: 1, status: 'pending' })
    expect(operation.payload.measurements).toEqual(record?.measurements)
    render(<RecordValues log={log} measurements={record!.measurements} />)
    expect(screen.getByText('0 L/s')).toBeTruthy()
  })

  it('corrige preservando identificadores, unidades y versiones anteriores', async () => {
    const first = await saveLog(db, input)
    const before = await getRecord(first.id, db)
    const correction = { id: first.id, expectedVersion: 1, reason: '  Lectura revisada  ' }
    await db.plantParameters.update(flow.id, { label: 'Caudal alternativo', unit: 'm³/h', version: 2 })
    const updated = await saveLog(db, { ...input, readings: { [flow.id]: { value: '1,25' } } }, { correction })
    expect(updated).toMatchObject({ id: first.id, createdAt: first.createdAt, version: 2 })
    const result = await getRecord(first.id, db)
    expect(result?.measurements[0]).toMatchObject({ id: before?.measurements[0].id, parameterLabel: 'Caudal', parameterVersion: 1, unit: 'L/s', value: 1.25 })
    expect(result?.revisions.map(item => [item.version, item.reason, item.snapshot.measurements[0].value]))
      .toEqual([[2, 'Lectura revisada', 1.25], [1, 'Creación del registro', 0]])
    const [operation] = await db.outbox.where('[entityId+targetVersion]').equals([first.id, 2]).toArray()
    expect(operation).toMatchObject({ baseVersion: 1, targetVersion: 2, operationType: 'update', status: 'pending' })
    const next = await saveLog(db, input)
    expect((await getRecord(next.id, db))?.measurements[0]).toMatchObject({ unit: 'm³/h', parameterVersion: 2 })
  })

  it('rechaza un formulario abierto con unidades de una configuración anterior', async () => {
    const expectedParameterSignature = parameterSignature(await activeParameters(input.plantId, db))
    await db.plantParameters.update(flow.id, { unit: 'm³/h', version: 2 })
    await expect(saveLog(db, input, { expectedParameterSignature })).rejects.toThrow(/configuración/)
    expect(await db.operationLogs.count()).toBe(3)
    expect(await db.outbox.count()).toBe(0)
  })

  it('exige motivo y detecta una corrección concurrente', async () => {
    const log = await saveLog(db, input)
    const correction = { id: log.id, expectedVersion: 1, reason: ' ' }
    await expect(saveLog(db, input, { correction })).rejects.toThrow(/motivo/)
    const otherTab = new XieDatabase(db.name)
    try {
      const options = { correction: { ...correction, reason: 'Revisión' } }
      const results = await Promise.allSettled([saveLog(db, input, options), saveLog(otherTab, input, options)])
      expect(results.map(item => item.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(results.find(item => item.status === 'rejected')).toMatchObject({ reason: expect.objectContaining({ message: expect.stringMatching(/otra pestaña/) }) })
      expect(await db.outbox.count()).toBe(2)
    } finally { otherTab.close() }
  })

  it('revierte creación y corrección si falla el último paso de escritura', async () => {
    const first = await saveLog(db, input)
    const before = await getRecord(first.id, db)
    const counts = () => Promise.all([db.operationLogs.count(), db.measurements.count(), db.logRevisions.count(), db.outbox.count()])
    const original = await counts()
    const fail = () => { throw new Error('Fallo de outbox') }
    db.outbox.hook('creating', fail)
    try {
      await expect(saveLog(db, input)).rejects.toThrow(/Fallo de outbox/)
      await expect(saveLog(db, { ...input, notes: 'Cambio' }, {
        correction: { id: first.id, expectedVersion: 1, reason: 'Cambio de prueba' },
      })).rejects.toThrow(/Fallo de outbox/)
      expect(await counts()).toEqual(original)
      expect(await getRecord(first.id, db)).toEqual(before)
    } finally { db.outbox.hook('creating').unsubscribe(fail) }
  })

  it('filtra historial y calcula contadores por fecha operativa y fecha de creación', async () => {
    const log = await saveLog(db, input)
    const newer = await saveLog(db, { ...input, date: '2025-04-01', notes: 'Limpieza', responsibleName: 'Operador ficticio beta' })
    const logs = (await logsForPlant(input.plantId, db)).filter(item => !item.seeded)
    expect(logs.map(item => item.id)).toEqual([newer.id, log.id])
    expect(filterHistory(logs, '2025-03-10', '2025-03-10', 'FILTROS')).toEqual([log])
    expect(filterHistory(logs, '', '', 'bEtA')).toEqual([newer])
    expect(dashboardCounts(logs, new Date('2025-04-01T04:59:00Z'))).toMatchObject({ monthly: 1 })
    expect(dashboardCounts(logs, new Date(log.createdAt)).today).toBe(2)
  })
})
