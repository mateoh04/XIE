import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Route, Routes, useNavigate } from 'react-router'
import type { Session } from '@supabase/supabase-js'
import { OfflineText, useStatus } from '../app/Status'
import { WorkspaceContext } from '../app/WorkspaceContext'
import { WorkspaceView } from '../app/WorkspaceView'
import { authorizedCatalog, verifyMembership } from '../infrastructure/catalog'
import { SyncControls } from './SyncControls'
import { supabase } from '../infrastructure/supabase'
import { ActiveVault, blockVault, defaultInactivityMinutes, defaultOfflineDays, localVaults, provision, scopeKey, unlock,
  type Catalog, type VaultScope } from '../infrastructure/vault'

const offlineRequired = 'Se requiere verificar el acceso en línea.'
type Directory = Awaited<ReturnType<typeof localVaults>>

export default function Account() {
  const navigate = useNavigate()
  const { online } = useStatus()
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(!supabase)
  const [active, setActive] = useState<ActiveVault>()
  const activeRef = useRef<ActiveVault | undefined>(undefined)
  const userRef = useRef<string | undefined>(undefined)
  const action = useRef<AbortController | undefined>(undefined)
  const channel = useRef<BroadcastChannel | undefined>(undefined)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [directory, setDirectory] = useState<Directory>([])
  const [catalog, setCatalog] = useState<{ user: string; entries: Catalog[] }>()
  const [check, setCheck] = useState(0)
  const [chosen, setChosen] = useState('')
  const [offlineChoice, setOfflineChoice] = useState('')
  const [enable, setEnable] = useState(false)
  const [warn, setWarn] = useState(false)
  const user = session?.user.id

  const close = useCallback((announce = false) => {
    action.current?.abort()
    const previous = activeRef.current
    activeRef.current = undefined
    previous?.close()
    if (announce && previous) channel.current?.postMessage({ lock: scopeKey(previous.scope) })
    setActive(undefined)
    setBusy(false)
    setWarn(false)
  }, [])

  useEffect(() => {
    const connection = supabase?.auth.onAuthStateChange((_event, next) => {
      const nextUser = next?.user.id
      if (nextUser !== userRef.current) {
        close(true)
        setDirectory([])
        setCatalog(undefined)
        setChosen('')
        setOfflineChoice('')
        setEnable(false)
        userRef.current = nextUser
      }
      setSession(next)
      setReady(true)
    })
    const bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('xie-vault-lock') : undefined
    channel.current = bus
    if (bus) bus.onmessage = event => {
      const current = activeRef.current
      if (current && (event.data?.lock === scopeKey(current.scope) || event.data?.logout === current.scope.userId)) close()
      if (event.data?.logout === userRef.current && userRef.current) void supabase?.auth.signOut({ scope: 'local' })
    }
    return () => {
      connection?.data.subscription.unsubscribe()
      bus?.close()
      channel.current = undefined
      action.current?.abort()
      activeRef.current?.close()
      activeRef.current = undefined
    }
  }, [close])

  useEffect(() => {
    if (!ready) return
    const request = new AbortController()
    void localVaults(user).then(rows => { if (!request.signal.aborted) setDirectory(rows) }, () => {
      if (!request.signal.aborted) setError('No se pudo consultar el almacenamiento protegido.')
    })
    return () => request.abort()
  }, [user, ready, active, check])

  useEffect(() => {
    if (!user || !supabase || !online) return
    const request = new AbortController()
    const client = supabase
    void (async () => {
      try {
        const entries = await authorizedCatalog(client, user, request.signal)
        if (request.signal.aborted || userRef.current !== user) return
        const rows = await localVaults(user)
        if (request.signal.aborted || userRef.current !== user) return
        const unavailable: Directory = []
        for (const row of rows.filter(row => !entries.some(entry => entry.organization.id === row.organizationId))) {
          if (!await verifyMembership(client, row, request.signal)) unavailable.push(row)
        }
        if (request.signal.aborted || userRef.current !== user) return
        const current = activeRef.current
        const lostAccess = current && unavailable.some(row => row.id === scopeKey(current.scope))
        if (lostAccess) close(true)
        await Promise.all(unavailable.map(blockVault))
        if (!request.signal.aborted && userRef.current === user) {
          if (lostAccess) setError(offlineRequired)
          setCatalog({ user, entries })
          setDirectory(rows.map(row => unavailable.includes(row) ? { ...row, blocked: true } : row))
        }
      } catch {
        if (!request.signal.aborted) setError('No se pudo verificar el acceso en línea. Intenta de nuevo.')
      }
    })()
    return () => request.abort()
  }, [user, online, check, close])

  const syncRevoked = useCallback(() => {
    close(true)
    setError(offlineRequired)
    setCheck(value => value + 1)
  }, [close])

  useEffect(() => {
    const recheck = () => setCheck(value => value + 1)
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [])

  useEffect(() => {
    if (!active) return
    let last = Date.now()
    const touch = () => { last = Date.now() }
    const tick = () => {
      const now = Date.now()
      if (!active.isUsable()) {
        close(true)
        setError(offlineRequired)
      } else if (now - last >= active.policy.inactivityMinutes * 60000) {
        close(true)
        setError('El espacio se bloqueó por inactividad.')
      } else setWarn(active.policy.expiresAt - now < 86400000)
    }
    const timer = window.setInterval(tick, 1000)
    const pageHide = () => close()
    window.addEventListener('pagehide', pageHide)
    document.addEventListener('visibilitychange', tick)
    window.addEventListener('pointerdown', touch)
    window.addEventListener('keydown', touch)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('pagehide', pageHide)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('pointerdown', touch)
      window.removeEventListener('keydown', touch)
    }
  }, [active, close])

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const form = event.currentTarget
    const fields = new FormData(form)
    setBusy(true)
    setError('')
    try {
      const result = await supabase.auth.signInWithPassword({
        email: String(fields.get('email') ?? '').trim(), password: String(fields.get('password') ?? ''),
      })
      if (result.error) throw result.error
    } catch {
      setError('No se pudo iniciar sesión. Verifica tus datos y tu conexión.')
    } finally {
      form.reset()
      setBusy(false)
    }
  }

  async function signOut() {
    close(true)
    if (userRef.current) channel.current?.postMessage({ logout: userRef.current })
    setBusy(true)
    setError('')
    navigate('/acceso', { replace: true })
    try {
      const result = await supabase?.auth.signOut({ scope: 'local' })
      if (result?.error) throw result.error
    } catch {
      // Reload drops the SDK's in-memory session even if the remote sign-out request failed.
      location.replace('/acceso')
    } finally { setBusy(false) }
  }

  const entries = catalog?.user === user ? catalog?.entries ?? [] : []
  const selected = entries.find(item => item.organization.id === chosen) ?? entries[0]
  const rows = directory.filter(row => !user || row.userId === user)
  const available = user && online
    ? rows.find(row => row.organizationId === selected?.organization.id)
    : rows.find(row => row.id === offlineChoice) ?? rows.find(row => row.organizationId === selected?.organization.id) ?? rows[0]

  async function enter(event: FormEvent<HTMLFormElement>, create: boolean) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const passphrase = String(fields.get('passphrase') ?? '')
    if (create && passphrase !== fields.get('confirmPassphrase')) {
      setError('Las frases de acceso deben coincidir.')
      return
    }
    const target: VaultScope | undefined = user && online && selected
      ? { userId: user, organizationId: selected.organization.id } : available
    if (!target || (user && target.userId !== user) || (create && (!user || !online))) return
    setBusy(true)
    setError('')
    action.current?.abort()
    const request = new AbortController()
    action.current = request
    const expectedUser = userRef.current
    try {
      let entry: Catalog | undefined
      const days = Number(fields.get('days') ?? defaultOfflineDays)
      const minutes = Number(fields.get('minutes') ?? defaultInactivityMinutes)
      if (user && online && supabase) {
        if (!await verifyMembership(supabase, target, request.signal)) {
          await blockVault(target)
          throw new Error(offlineRequired)
        }
        const authorized = await authorizedCatalog(supabase, user, request.signal)
        entry = authorized.find(item => item.organization.id === target.organizationId)
        if (!entry) {
          throw new Error('No se pudo descargar el catálogo completo de la organización.')
        }
      }
      if (request.signal.aborted || expectedUser !== userRef.current) return
      if (create && !entry?.plants.length) throw new Error('La organización no tiene una planta autorizada para descargar.')
      const workspace = create
        ? await provision(target, entry!, passphrase, days, minutes)
        : await unlock(target, passphrase, entry && fields.get('renew') === 'yes' ? { catalog: entry, days, minutes } : undefined)
      if (request.signal.aborted || expectedUser !== userRef.current) {
        workspace.close()
        return
      }
      activeRef.current = workspace
      setActive(workspace)
      setEnable(false)
      navigate('/acceso/', { replace: true })
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : 'No se pudo abrir el espacio protegido.')
    } finally {
      form.reset()
      if (action.current === request) setBusy(false)
    }
  }

  if (active && (!user || active.scope.userId === user)) return <WorkspaceContext.Provider value={active}>
    <Routes><Route path="/acceso/*" element={<WorkspaceView syncPanel={
      <SyncControls vault={active} userId={user} onRevoked={syncRevoked} onSignIn={() => {
        if (user) void signOut()
        else { close(true); navigate('/acceso', { replace: true }) }
      }} />
    } controls={<div className="account-actions">
      <span>{user && online ? 'Sesión en línea · espacio local' : 'Acceso local sin conexión'}</span>
      {warn && <span role="status">El acceso local vence en menos de un día.</span>}
      <div className="actions">
        <button className="button-secondary" onClick={() => { close(true); navigate('/acceso', { replace: true }) }}>Bloquear espacio</button>
        {user && <button className="button-secondary" onClick={() => void signOut()}>Cerrar sesión</button>}
      </div>
    </div>} />} /></Routes>
  </WorkspaceContext.Provider>

  const prioritizeLocal = Boolean(available && (!online || !user))
  const localAccess = ready && (available || (user && enable)) && <form className="card" onSubmit={event => void enter(event, !available)}>
      {!online && available && <h2>Continuar sin conexión</h2>}
      {available && !online ? <h3>Espacio de trabajo bloqueado</h3>
        : <h2>{available ? 'Espacio de trabajo bloqueado' : 'Proteger el acceso local'}</h2>}
      {available && <p>Una bóveda autorizada y vigente se abre con la frase local. Para sincronizar o renovar el permiso, inicia sesión en línea.</p>}
      {(!user || !online) && <label>Espacio guardado
        <select value={available?.id} onChange={event => setOfflineChoice(event.target.value)}>
          {rows.map(row => <option value={row.id} key={row.id}>Cuenta {row.userId.slice(-8)} · organización {row.organizationId.slice(-8)}</option>)}
        </select>
      </label>}
      {available?.blocked && <p>{offlineRequired}</p>}
      <fieldset disabled={busy || Boolean(available?.blocked && (!user || !online))}>
        <legend>Frase local</legend>
        <label>Frase de acceso local<input name="passphrase" type="password" minLength={14} maxLength={256} required autoComplete={available ? 'current-password' : 'new-password'} /></label>
        {!available && <label>Confirmar frase local<input name="confirmPassphrase" type="password" minLength={14} maxLength={256} required autoComplete="new-password" /></label>}
        <p>Usa al menos 14 caracteres y una frase distinta de tu contraseña de Supabase. Si la olvidas, los datos pendientes podrían ser irrecuperables. Habilita el acceso solo en un dispositivo de confianza.</p>
        {online && user && <>
          {available && <label><input name="renew" value="yes" type="checkbox" defaultChecked /> Renovar permiso y descargar catálogo</label>}
          <div className="fields">
            <label>Días de acceso local<input name="days" type="number" min={1} max={7} defaultValue={defaultOfflineDays} required /></label>
            <label>Minutos de inactividad antes del bloqueo<input name="minutes" type="number" min={1} max={30} defaultValue={defaultInactivityMinutes} required /></label>
          </div>
        </>}
        <button>{busy ? 'Preparando espacio…' : available ? 'Desbloquear espacio' : 'Crear espacio protegido'}</button>
      </fieldset>
    </form>

  return <main className="access-page">
    <nav className="actions" aria-label="Acceso a XIE">
      <Link to="/">Volver a la demostración</Link><Link to="/ayuda">Ayuda</Link>
    </nav>
    <h1>Acceso de organizaciones</h1>
    <p><OfflineText />.</p>
    {error && <p role="alert" className="error">{error}</p>}
    {prioritizeLocal && localAccess}
    {ready && !online && <p>El inicio de sesión remoto requiere conexión.</p>}
    {!ready ? <p role="status">Preparando acceso…</p> : user ? <section className="card">
      <div className="section-header"><h2>Mis organizaciones</h2><button disabled={busy} onClick={() => void signOut()}>Cerrar sesión</button></div>
      {catalog?.user === user ? entries.length === 0 ? <p>Tu cuenta todavía no tiene una organización asignada.</p> :
        <ul>{entries.map(entry => <li key={entry.organization.id}><strong>{entry.organization.name}</strong>
          <ul>{entry.aqueducts.map(aqueduct => <li key={aqueduct.id}>{aqueduct.name}
            <ul>{entry.plants.filter(plant => plant.aqueductId === aqueduct.id).map(plant => <li key={plant.id}>{plant.name}</li>)}</ul>
          </li>)}</ul>
        </li>)}</ul> : <p role="status">{online ? 'Consultando organizaciones…' : offlineRequired}</p>}
      {entries.length > 0 && <label>Organización autorizada
        <select value={selected?.organization.id} onChange={event => { setChosen(event.target.value); setEnable(false) }}>
          {entries.map(entry => <option key={entry.organization.id} value={entry.organization.id}>Elegir {entry.organization.name}</option>)}
        </select>
      </label>}
      {selected && !available && !enable && <button disabled={!online || busy} onClick={() => setEnable(true)}>Habilitar acceso sin conexión</button>}
    </section> : supabase ? <form className="card" onSubmit={signIn}>
      <h2>Inicio de sesión remoto</h2>
      <fieldset disabled={busy || !online}>
        <legend>Credenciales de la organización</legend>
        <div className="fields">
          <label>Correo electrónico<input type="email" name="email" autoComplete="username" required /></label>
          <label>Contraseña<input type="password" name="password" autoComplete="current-password" required /></label>
        </div>
        <button>{busy ? 'Ingresando…' : 'Iniciar sesión'}</button>
      </fieldset>
    </form> : <p className="card" role="status">El acceso de organizaciones requiere configurar Supabase con una clave pública.</p>}
    {!prioritizeLocal && localAccess}
  </main>
}
