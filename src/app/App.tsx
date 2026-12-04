import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { useMatch } from 'react-router'
import { db } from '../infrastructure/database'
import { initialize } from '../infrastructure/seed'
import { StatusProvider } from './Status'
import { WorkspaceContext } from './WorkspaceContext'
import { WorkspaceView } from './WorkspaceView'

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

export function App() {
  const account = useMatch('/acceso/*')
  return <StatusProvider>{account ? <ReadBoundary><Suspense fallback={<main role="status">Cargando acceso…</main>}>
    <Account />
  </Suspense></ReadBoundary> : <DemoApp />}</StatusProvider>
}

const demoWorkspace = { database: db, commit: <T,>(write: () => Promise<T>) => write() }

function DemoApp() {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => { void initialize().then(() => setState('ready'), () => setState('failed')) }, [])
  if (state === 'loading') return <main role="status">Preparando la bitácora local…</main>
  if (state === 'failed') return <main role="alert">
    <h1>No se pudo preparar la bitácora</h1><p>Revisa los permisos y el espacio de almacenamiento del navegador.</p>
    <button onClick={() => location.reload()}>Reintentar</button>
  </main>
  return <WorkspaceContext.Provider value={demoWorkspace}><ReadBoundary><WorkspaceView /></ReadBoundary></WorkspaceContext.Provider>
}
