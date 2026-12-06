import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useWorkspace } from '../app/WorkspaceContext'
import { useStatus } from '../app/Status'
import type { Parameter, Plant } from '../domain/models'
import { formatTime } from '../domain/time'
import { openSyncTransport } from '../infrastructure/sync-transport'
import { ActiveVault } from '../infrastructure/vault'
import { PlantConfigurationEditor } from './PlantConfigurationEditor'

type RevisionPage = Awaited<ReturnType<Awaited<ReturnType<typeof openSyncTransport>>['configurationHistory']>>
type DisplayParameter = Pick<Parameter, 'id' | 'label' | 'unit' | 'active' | 'required' | 'displayOrder'> & { productName?: string | null }

function Parameters({ items }: { items: DisplayParameter[] }) {
  if (!items.length) return <p>No hay parámetros configurados.</p>
  return <ul className="parameter-list">{[...items].sort((a, b) => a.displayOrder - b.displayOrder || a.id.localeCompare(b.id)).map(item =>
    <li key={item.id}><strong>{item.label}</strong>
      <span>{item.unit || 'Sin unidad'} · <span className={item.active ? 'badge' : undefined}>{item.active ? 'Activo' : 'Inactivo'}</span></span>
      <small>{item.required ? 'Obligatorio' : 'Opcional'} · Orden {item.displayOrder}
        {item.productName && <> · Producto sugerido: {item.productName}</>}</small></li>)}</ul>
}

export function PlantConfiguration({ plant }: { plant: Plant }) {
  const workspace = useWorkspace()
  const { database, scope } = workspace
  const { online } = useStatus()
  const local = useLiveQuery(() => database.transaction('r', database.plants, database.plantParameters, async () => ({
    version: (await database.plants.get(plant.id))?.parameterConfigVersion,
    parameters: await database.plantParameters.where('plantId').equals(plant.id).toArray(),
  })), [database, plant.id])
  const [page, setPage] = useState<RevisionPage>()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  async function loadHistory(afterVersion: number) {
    if (!scope || !online || request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setFailed(false)
    try {
      const transport = await openSyncTransport(scope, controller.signal)
      const revisions = await transport.configurationHistory(plant.id, afterVersion)
      if (!controller.signal.aborted) setPage(revisions)
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true)
        setPage(undefined)
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <section className="card" aria-labelledby="plant-configuration">
    <h2 id="plant-configuration">Configuración de PTAP</h2>
    <p><strong>{plant.name}</strong></p>
    {scope && local && <p>Copia local{local.version ? ` · Versión ${local.version}` : ' · Versión de configuración no disponible'}.
      {online ? ' Usa Sincronizar ahora para actualizarla.' : ' Sin conexión. La copia puede estar desactualizada.'}</p>
    }
    {!scope && <p>Catálogo de demostración.</p>}
    {online && local?.version !== undefined && plant.available !== false && workspace instanceof ActiveVault
      ? <PlantConfigurationEditor plant={plant} vault={workspace} /> : <p>La edición está deshabilitada.</p>}
    {local ? <Parameters items={local.parameters} /> : <p role="status">Cargando parámetros…</p>}
    {scope && online && plant.available !== false && local?.version !== undefined && <>
      <button type="button" disabled={busy} onClick={() => void loadHistory(1)}>Consultar historial de configuración</button>
      {busy && <p role="status">Consultando historial…</p>}
      {failed && <p role="alert">No se pudo consultar el historial con esta sesión.</p>}
      {page && (page.length ? <ol>{page.map(revision => <li key={revision.requestId}>
        <details><summary>Versión {revision.version} · {formatTime(revision.changedAt)}</summary>
          <p>{revision.reason}</p><p>Responsable del cambio: {revision.actorId}</p>
          <h3>Antes</h3><Parameters items={revision.before} />
          <h3>Después</h3><Parameters items={revision.after} />
        </details></li>)}</ol> : <p>No hay revisiones en esta página.</p>)}
      {page?.length === 10 && <button type="button" disabled={busy} onClick={() => void loadHistory(page[9].version)}>Página siguiente</button>}
    </>}
  </section>
}
