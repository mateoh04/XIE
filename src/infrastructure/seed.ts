import { localTime } from '../domain/time'
import { db } from './database'
import { saveLog } from './repository'

export const demoOperator = 'Operador de demostración'

export async function initialize(database = db) {
  return database.transaction('rw', database.tables, async () => {
    if (await database.metadata.get('demo-v1')) return
    const organizationId = crypto.randomUUID()
    const aqueductId = crypto.randomUUID()
    const plantId = crypto.randomUUID()
    await database.organizations.add({ id: organizationId, name: 'Organización comunitaria de demostración', isDemo: true })
    await database.aqueducts.add({ id: aqueductId, organizationId, name: 'Acueducto El Frailejón — Demo', location: 'Sumapaz, Bogotá' })
    await database.plants.add({ id: plantId, aqueductId, name: 'PTAP Principal — Demo' })
    const parameters = [
      ['flow', 'Caudal', 'L/s'], ['ph', 'pH', ''], ['turbidity', 'Turbiedad', 'UNT'],
      ['chlorine', 'Cloro residual libre', 'mg/L'], ['dosage', 'Dosificación', 'mg/L'],
    ].map(([code, label, unit], index) => ({
      id: crypto.randomUUID(), plantId, code, label, unit, required: false, active: true,
      displayOrder: index, version: 1, productName: code === 'dosage' ? 'Producto de demostración' : undefined,
    }))
    await database.plantParameters.bulkAdd(parameters)
    for (const daysAgo of [3, 2, 1]) {
      const date = localTime(new Date(Date.now() - daysAgo * 86400000)).slice(0, 10)
      await saveLog(database, {
        organizationId, aqueductId, plantId, date, time: '08:00', responsibleName: demoOperator,
        notes: 'Recorrido de operación (ejemplo ficticio).', maintenanceDescription: '',
        readings: { [parameters[0].id]: { value: String(4 + daysAgo / 10) } },
      }, { seeded: true })
    }
    await database.metadata.add({ key: 'demo-v1', value: new Date().toISOString() })
  })
}
