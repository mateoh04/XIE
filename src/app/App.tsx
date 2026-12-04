import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ClipboardList, Droplet, House, Settings as SettingsIcon, Wifi, WifiOff } from 'lucide-react'
import { NavLink, Route, Routes, useMatch, useNavigate, useSearchParams } from 'react-router'
import { db } from '../infrastructure/database'
import { initialize } from '../infrastructure/seed'
import { Dashboard, History, Settings } from '../features/Overview'
import { RecordPage } from '../features/RecordPage'
import { LogFormPage } from '../features/LogForm'
import { StatusProvider, useStatus } from './Status'

const Account = lazy(() => import('../features/Account'))

export class ReadBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <section className="card" role="alert">
      <h1>No se pudo consultar el almacenamiento local</h1>
      <button onClick={() => location.reload()}>Volver a cargar</button>
    </section> : this.props.children
  }
}

function Workspace() {
  const catalog = useLiveQuery(async () => {
    const [organizations, aqueducts, plants] = await Promise.all([
      db.organizations.toArray(), db.aqueducts.toArray(), db.plants.toArray(),
    ])
    return { organizations, aqueducts, plants }
  })
  const [params] = useSearchParams()
  const navigate = useNavigate()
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
  const nav = [
    { path: '/', title: 'Inicio', icon: House }, { path: '/historial', title: 'Historial', icon: ClipboardList },
    { path: '/ajustes', title: 'Ajustes', icon: SettingsIcon },
  ]
  return <div className="shell">
    <aside className="sidebar">
      <NavLink className="brand" to={'/' + suffix}><img width="40" height="40" alt="Ícono provisional de XIE" src="/icons/xie.svg" />XIE</NavLink>
      <nav aria-label="Navegación principal">{nav.map(({ path, title, icon: Icon }) =>
        <NavLink key={path} to={path + suffix} end={path === '/'}><Icon size={19} aria-hidden="true" />{title}</NavLink>,
      )}</nav>
    </aside>
    <div className="workspace">
      <header className="topbar"><span className="badge">Modo demostración</span>
        <NavLink to="/acceso">Acceso de organizaciones</NavLink>
        <span className="connection">{online ? <Wifi size={17} /> : <WifiOff size={17} />}{online ? 'En línea' : 'Sin conexión'}</span>
      </header>
      <main id="contenido">
        <section className="context" aria-label="Selección de planta">
          <div><span>Organización</span><strong>{organization.name}</strong></div>
          <label>Acueducto<select value={aqueduct.id} onChange={event => navigate('/?acueducto=' + event.target.value)}>
            {catalog.aqueducts.filter(item => catalog.plants.some(itemPlant => itemPlant.aqueductId === item.id))
              .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label>Planta de tratamiento<select value={plant.id} onChange={event => navigate('/?planta=' + event.target.value)}>
            {catalog.plants.filter(item => item.aqueductId === aqueduct.id)
              .map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
        </section>
        <Routes>
          <Route index element={<Dashboard key={plant.id} scope={scope} suffix={suffix} />} />
          <Route path="historial" element={<History key={plant.id} plantId={plant.id} suffix={suffix} />} />
          <Route path="registro/nuevo" element={<LogFormPage key={plant.id} scope={scope} />} />
          <Route path="registro/:id" element={<RecordPage />} />
          <Route path="registro/:id/corregir" element={<LogFormPage scope={scope} />} />
          <Route path="ajustes" element={<Settings key={organization.id} organizationId={organization.id} suffix={suffix} />} />
          <Route path="*" element={<h1>Página no encontrada</h1>} />
        </Routes>
        <footer><Droplet size={17} aria-hidden="true" /> Registro interno de XIE. No constituye una certificación de la calidad del agua.</footer>
      </main>
    </div>
  </div>
}

export function App() {
  const account = useMatch('/acceso')
  return account ? <ReadBoundary><Suspense fallback={<main role="status">Cargando acceso…</main>}>
    <Account />
  </Suspense></ReadBoundary> : <DemoApp />
}

function DemoApp() {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => { void initialize().then(() => setState('ready'), () => setState('failed')) }, [])
  if (state === 'loading') return <main role="status">Preparando la bitácora local…</main>
  if (state === 'failed') return <main role="alert">
    <h1>No se pudo preparar la bitácora</h1><p>Revisa los permisos y el espacio de almacenamiento del navegador.</p>
    <button onClick={() => location.reload()}>Reintentar</button>
  </main>
  return <StatusProvider><ReadBoundary><Workspace /></ReadBoundary></StatusProvider>
}
