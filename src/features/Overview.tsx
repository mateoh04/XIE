import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Activity, ArrowRight, CalendarDays, CloudUpload, Plus } from 'lucide-react'
import { Link } from 'react-router'
import { OfflineText, useStatus } from '../app/Status'
import { useWorkspace, useWorkspacePath } from '../app/WorkspaceContext'
import type { Log, Plant, Scope } from '../domain/models'
import { PlantConfiguration } from './PlantConfiguration'
import { formatTime } from '../domain/time'
import { dashboardCounts, filterHistory, logsForPlant, pendingForOrganization } from '../infrastructure/repository'
import packageInfo from '../../package.json'

function RecordList({ logs, suffix, empty }: { logs: Log[]; suffix: string; empty: string }) {
  const path = useWorkspacePath()
  const { database } = useWorkspace()
  const indicators = useLiveQuery(async () => {
    if (!database.protectedSchema) return new Map()
    const [states, pending, reviews] = await Promise.all([
      database.syncRecords.toArray(), database.outbox.toArray(), database.syncConflicts.toCollection().primaryKeys(),
    ])
    const counts = new Set(pending.map(item => item.entityId))
    const confirmed = new Map(states.map(state => [state.entityId, state.confirmedVersion]))
    const blocked = new Set(reviews)
    return new Map(logs.map(log => [log.id, blocked.has(log.id) ? 'Requiere revisión' : counts.has(log.id) ?
      'Pendiente de sincronización' : (confirmed.get(log.id) ?? 0) >= log.version ? 'Sincronizado' : 'Guardado en este dispositivo']))
  }, [database, logs])
  if (!logs.length) return <p className="empty">{empty}</p>
  return <ul className="record-list">{logs.map(log => <li key={log.id}>
    <Link to={path('/registro/' + log.id) + suffix}>
      <div><strong>{formatTime(log.recordedAt)}</strong><span>{log.responsibleName}{log.seeded && ' · Ejemplo'}</span></div>
      {indicators?.get(log.id) && <span>{indicators.get(log.id)}</span>}
      <ArrowRight size={19} aria-hidden="true" />
    </Link>
  </li>)}</ul>
}
export function Dashboard({ scope, suffix }: { scope: Scope; suffix: string }) {
  const { database, scope: identity } = useWorkspace()
  const path = useWorkspacePath()
  const logs = useLiveQuery(() => logsForPlant(scope.plantId, database), [scope.plantId, database])
  const pending = useLiveQuery(() => pendingForOrganization(scope.organizationId, database), [scope.organizationId, database])
  const { online } = useStatus()
  const counts = logs && dashboardCounts(logs)
  return <>
    <section className="hero">
      <div><p>Operación de planta</p><h1>Bitácora PTAP</h1><span>Consulta y registra la operación diaria de tu planta.</span></div>
      <Link className="button" to={path('/registro/nuevo') + suffix}><Plus size={20} />Nuevo registro</Link>
    </section>
    <div className="stats">
      <article className="card"><CalendarDays size={21} /><span>Registros del mes</span><strong>{counts?.monthly ?? '…'}</strong></article>
      <article className="card"><Activity size={21} /><span>Registros creados hoy</span><strong>{counts?.today ?? '…'}</strong></article>
      <Link className="card" to={path('/ajustes') + suffix + '#pendientes'}><CloudUpload size={21} /><span>Pendientes de sincronización</span><strong>{pending?.length ?? '…'}</strong></Link>
    </div>
    <section className="card"><div className="section-header"><h2>Registros recientes</h2><Link to={path('/historial') + suffix}>Ver historial</Link></div>
      {identity && <p>Consulta registros guardados en este espacio y cambios descargados del servidor.</p>}
      {logs ? <RecordList logs={logs.slice(0, 5)} suffix={suffix} empty="Esta planta aún no tiene registros." /> : <p role="status">Cargando registros…</p>}
    </section>
    <section className="card"><div className="section-header"><h2>Documentos</h2>
      <Link to={path('/documentos') + suffix}>Consultar documentos</Link></div></section>
    <section className="card"><div className="section-header"><h2>Obligaciones</h2>
      <Link to={path('/obligaciones') + suffix}>Consultar calendario</Link></div></section>
    <section className="card"><div className="section-header"><h2>Orientación</h2>
      <Link to={path('/orientacion') + suffix}>Consultar guías</Link></div></section>
    <section className="card"><div className="section-header"><h2>Ayuda</h2>
      <Link to={path('/ayuda') + suffix}>Consultar Ayuda</Link></div></section>
    <section className="card"><h2>Disponibilidad</h2><p>{online ? 'El navegador indica conexión' : 'Sin conexión'}. <OfflineText />.</p></section>
  </>
}

export function History({ plantId, suffix }: { plantId: string; suffix: string }) {
  const { database } = useWorkspace()
  const path = useWorkspacePath()
  const logs = useLiveQuery(() => logsForPlant(plantId, database), [plantId, database])
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [search, setSearch] = useState('')
  return <><div className="section-header"><h1>Historial</h1><Link className="button" to={path('/registro/nuevo') + suffix}><Plus size={20} />Nuevo registro</Link></div>
    <section className="card">
      <div className="fields filters">
        <label>Buscar por responsable o notas<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label>Desde<input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label>
        <label>Hasta<input type="date" value={to} onChange={event => setTo(event.target.value)} /></label>
      </div>
      {from && to && from > to ? <p role="alert">La fecha final debe ser igual o posterior a la inicial.</p> : logs ?
        <RecordList logs={filterHistory(logs, from, to, search)} suffix={suffix}
          empty={logs.length ? 'No hay registros que coincidan con los filtros.' : 'Esta planta aún no tiene registros.'} /> :
        <p role="status">Cargando historial…</p>}
    </section>
  </>
}

export function Settings({ organizationId, plant }: { organizationId: string; plant: Plant }) {
  const { database, scope } = useWorkspace()
  const path = useWorkspacePath()
  const operations = useLiveQuery(() => pendingForOrganization(organizationId, database), [organizationId, database])
  const { storage, requestStorage } = useStatus()
  return <><h1>Ajustes</h1>
    <section className="card"><h2>XIE v{packageInfo.version}</h2><p>{scope ? 'Espacio local protegido.' : 'Modo demostración con datos ficticios. Ícono provisional de XIE.'}</p>
      <p><OfflineText />.</p><p role="status">{storage}</p>
      <button type="button" onClick={() => void requestStorage()}>Solicitar almacenamiento persistente</button>
      <p>El navegador puede eliminar datos locales. Usa únicamente información ficticia.</p>
    </section>
    <PlantConfiguration plant={plant} />
    <section className="card" id="pendientes"><h2>Operaciones pendientes</h2>
      <p>{scope ? 'Los pendientes se retiran al guardar un acuse válido del servidor. Los registros en revisión conservan sus cambios.' :
        'La demostración mantiene sus operaciones en este dispositivo.'}</p>
      {!operations ? <p role="status">Cargando operaciones…</p> : operations.length === 0 ? <p>No hay operaciones pendientes.</p> :
        <ul className="record-list">{operations.map(operation => <li key={operation.operationId}>
          <Link to={path('/registro/' + operation.entityId) + '?planta=' + operation.payload.log.plantId}>
            <div><strong>{operation.operationType === 'create' ? 'Creación' : 'Corrección'} · versión {operation.targetVersion}</strong>
              <span>{formatTime(operation.createdAt)} · Pendiente de sincronización</span>
              {operation.lastError && <span>{operation.lastError} Usa Sincronizar ahora para reintentar.</span>}</div>
            <ArrowRight size={19} aria-hidden="true" />
          </Link>
        </li>)}</ul>}
    </section>
    <section className="card"><h2>Alcance de esta versión</h2><p>{scope
      ? 'El historial contiene registros locales y datos descargados. La sincronización requiere un espacio abierto y una sesión en línea.'
      : 'La bitácora y sus revisiones se guardan en este navegador. La demostración carece de inicio de sesión y de protección de datos para uso en producción.'}</p></section>
  </>
}
