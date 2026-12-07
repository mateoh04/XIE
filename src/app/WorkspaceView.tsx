import type { ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { BookOpen, CalendarDays, CircleHelp, ClipboardList, Droplet, Ellipsis, FileText, FolderOpen, House, Settings as SettingsIcon, Wifi, WifiOff } from 'lucide-react'
import { Link, NavLink, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router'
import { Dashboard, History, Settings } from '../features/Overview'
import { RecordPage } from '../features/RecordPage'
import { LogFormPage } from '../features/LogForm'
import { ConflictPage } from '../features/ConflictPage'
import { ReportsPage } from '../features/reports/ReportsPage'
import { DocumentsPage } from '../features/DocumentsPage'
import { ObligationsPage } from '../features/ObligationsPage'
import { GuidancePage } from '../features/guidance/GuidancePage'
import { HelpPage } from '../features/help/HelpPage'
import { useStatus } from './Status'
import { useWorkspace, useWorkspacePath } from './WorkspaceContext'

export function WorkspaceView({ controls, syncPanel }: { controls?: ReactNode; syncPanel?: ReactNode }) {
  const { database: db, scope: identity } = useWorkspace()
  const workspacePath = useWorkspacePath()
  const catalog = useLiveQuery(async () => {
    const [organizations, aqueducts, plants] = await Promise.all([
      db.organizations.toArray(), db.aqueducts.toArray(), db.plants.toArray(),
    ])
    return { organizations, aqueducts, plants }
  }, [db])
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { online } = useStatus()
  if (!catalog) return <main role="status">Cargando organización y plantas…</main>
  const selected = catalog.plants.find(plant => plant.id === params.get('planta'))
  const aqueduct = catalog.aqueducts.find(item => item.id === selected?.aqueductId) ??
    catalog.aqueducts.find(item => item.id === params.get('acueducto')) ?? catalog.aqueducts[0]
  const plant = selected ?? catalog.plants.find(item => item.aqueductId === aqueduct?.id)
  const organization = catalog.organizations.find(item => item.id === aqueduct?.organizationId)
  if (!organization || !aqueduct || !plant) return <main role="alert">No hay plantas disponibles para esta selección.</main>
  const scope = { organizationId: organization.id, aqueductId: aqueduct.id, plantId: plant.id }
  const suffix = '?planta=' + plant.id
  const helpPath = workspacePath('/ayuda')
  const selectionPath = pathname === workspacePath('/informes') ? pathname : workspacePath('/')
  const nav = [
    { path: '/', title: 'Inicio', icon: House }, { path: '/historial', title: 'Historial', icon: ClipboardList },
    { path: '/informes', title: 'Informes', icon: FileText },
    { path: '/documentos', title: 'Documentos', icon: FolderOpen, visibility: 'desktop-nav' },
    { path: '/obligaciones', title: 'Obligaciones', icon: CalendarDays, visibility: 'desktop-nav' },
    { path: '/orientacion', title: 'Orientación', icon: BookOpen, visibility: 'desktop-nav' },
    { path: '/ayuda', title: 'Ayuda', icon: CircleHelp, visibility: 'desktop-nav' },
    { path: '/ajustes', title: 'Ajustes', icon: SettingsIcon, visibility: 'desktop-nav' },
    { path: '/mas', title: 'Más', icon: Ellipsis, visibility: 'mobile-nav' },
  ]
  return <div className="shell">
    <a className="skip-link button" href="#contenido">Ir al contenido</a>
    <aside className="sidebar">
      <NavLink className="brand" to={workspacePath('/') + suffix}><img width="40" height="40" alt="Ícono provisional de XIE" src="/icons/xie.svg" />XIE</NavLink>
      <nav aria-label="Navegación principal">{nav.map(({ path, title, icon: Icon, visibility }) =>
        <NavLink key={path} className={visibility} to={workspacePath(path) + suffix} end={path === '/'}><Icon size={19} aria-hidden="true" />{title}</NavLink>,
      )}</nav>
    </aside>
    <div className="workspace">
      <header className="topbar"><div className="topbar-context"><NavLink className="brand mobile-brand" to={workspacePath('/') + suffix}>
        <img src="/icons/xie.svg" width="32" height="32" alt="" />XIE</NavLink>
        <span className="badge">{identity ? 'Espacio de organización' : 'Modo demostración'}</span></div>
        <span className="connection">{online ? <Wifi size={17} /> : <WifiOff size={17} />}{online ? 'En línea' : 'Sin conexión'}</span>
        {controls ?? <NavLink to="/acceso">Acceso de organizaciones</NavLink>}
      </header>
      <main id="contenido" tabIndex={-1}>
        {syncPanel}
        <section className="context" aria-label="Selección de planta">
          <div className="context-organization"><span>Organización</span><strong>{organization.name}</strong></div>
          <label>Acueducto<select value={aqueduct.id} onChange={event => navigate(selectionPath + '?acueducto=' + event.target.value)}>
            {catalog.aqueducts.filter(item => catalog.plants.some(itemPlant => itemPlant.aqueductId === item.id))
              .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label>Planta de tratamiento<select value={plant.id} onChange={event => navigate(selectionPath + '?planta=' + event.target.value)}>
            {catalog.plants.filter(item => item.aqueductId === aqueduct.id)
              .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
        </section>
        {plant.available === false && <p role="status">Esta planta se conserva para consulta histórica. El catálogo vigente no permite editarla.</p>}
        <Routes>
          <Route index element={<Dashboard key={plant.id} scope={scope} suffix={suffix} />} />
          <Route path="historial" element={<History key={plant.id} plantId={plant.id} suffix={suffix} />} />
          <Route path="informes" element={<ReportsPage key={[identity?.userId, organization.id, plant.id].join('/')} scope={scope} />} />
          <Route path="documentos/:id?" element={<DocumentsPage key={organization.id} />} />
          <Route path="obligaciones" element={<ObligationsPage key={organization.id} />} />
          <Route path="orientacion/:id?" element={<GuidancePage />} />
          <Route path="ayuda/:topicId?" element={<HelpPage base={helpPath} />} />
          <Route path="mas" element={<><h1>Más</h1><div className="actions">
            <Link className="button-secondary button" to={workspacePath('/documentos') + suffix}><FolderOpen size={19} />Documentos</Link>
            <Link className="button-secondary button" to={workspacePath('/obligaciones') + suffix}><CalendarDays size={19} />Obligaciones</Link>
            <Link className="button-secondary button" to={workspacePath('/orientacion') + suffix}><BookOpen size={19} />Orientación</Link>
            <Link className="button-secondary button" to={helpPath + suffix}><CircleHelp size={19} />Ayuda</Link>
            <Link className="button-secondary button" to={workspacePath('/ajustes') + suffix}><SettingsIcon size={19} />Ajustes</Link>
          </div></>} />
          <Route path="registro/nuevo" element={<LogFormPage key={plant.id} scope={scope} />} />
          <Route path="registro/:id" element={<RecordPage />} />
          <Route path="registro/:id/corregir" element={<LogFormPage scope={scope} />} />
          <Route path="registro/:id/conflicto" element={<ConflictPage />} />
          <Route path="ajustes" element={<Settings key={plant.id} organizationId={organization.id} plant={plant} />} />
          <Route path="*" element={<h1>Página no encontrada</h1>} />
        </Routes>
        <footer><Droplet size={17} aria-hidden="true" /> Registro interno de XIE. No constituye una certificación de la calidad del agua.</footer>
      </main>
    </div>
  </div>
}
