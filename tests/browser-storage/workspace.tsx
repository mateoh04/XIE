import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router'
import { WorkspaceContext } from '../../src/app/WorkspaceContext'
import { WorkspaceView } from '../../src/app/WorkspaceView'
import { StatusProvider } from '../../src/app/Status'
import { provision } from '../../src/infrastructure/vault'
import { saveLog } from '../../src/infrastructure/repository'
import { pendingByVersion, preserveReview } from '../../src/infrastructure/sync-reconciliation'
import '../../src/styles/main.css'

export async function startWorkspace(withConflict = false) {
  const userId = crypto.randomUUID(), organizationId = crypto.randomUUID()
  const aqueductId = crypto.randomUUID(), plantId = crypto.randomUUID(), parameterId = crypto.randomUUID()
  const scope = { userId, organizationId }
  const input = {
    organizationId, aqueductId, plantId, date: '2026-01-02', time: '10:00', responsibleName: 'Fixture',
    notes: '', maintenanceDescription: '', readings: { [parameterId]: { value: '3' } },
  }
  const workspace = await provision(scope, {
    verifiedAt: Date.now(), organization: { id: organizationId, name: 'Demo', isDemo: false },
    aqueducts: [{ id: aqueductId, organizationId, location: '', name: 'Demo' }],
    plants: [{ id: plantId, aqueductId, name: 'Demo' }],
    parameters: [{ id: parameterId, plantId, code: 'flow', label: 'Caudal', unit: 'L/s', required: true,
      active: true, version: 1, displayOrder: 0 }],
  }, 'Frase ficticia ' + crypto.randomUUID(), 7, 10)
  const log = await workspace.commit(() => saveLog(workspace.database, input, { actorId: userId }), 'form')
  if (withConflict) await workspace.commit(async () => {
    const pending = await pendingByVersion(workspace.database, log.id)
    const { seeded, ...serverLog } = log
    if (seeded) throw new Error('El registro de prueba pertenece al espacio autenticado.')
    await preserveReview(workspace.database, pending, 'divergence', {
      log: { ...serverLog, version: 2 }, measurements: [],
    })
  })
  history.replaceState(null, '', '/acceso/registro/' + log.id + '?planta=' + plantId)
  createRoot(document.body.appendChild(document.createElement('div'))).render(
    <BrowserRouter><StatusProvider><WorkspaceContext.Provider value={workspace}>
      <Routes><Route path="/acceso/*" element={<WorkspaceView />} /></Routes>
    </WorkspaceContext.Provider></StatusProvider></BrowserRouter>,
  )
}
