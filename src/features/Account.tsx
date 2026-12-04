import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { supabase } from '../infrastructure/supabase'

type Plant = { id: string; name: string }
type Aqueduct = { id: string; name: string; plants: Plant[] }
type Organization = { id: string; name: string; aqueducts: Aqueduct[] }

function Organizations({ client }: { client: SupabaseClient }) {
  const [organizations, setOrganizations] = useState<Organization[]>()
  const [error, setError] = useState(false)
  useEffect(() => {
    const request = new AbortController()
    void (async () => {
      try {
        const result = await client.from('organizations').select('id,name,aqueducts(id,name,plants(id,name))')
          .order('name').abortSignal(request.signal)
        if (result.error) throw result.error
        if (!request.signal.aborted) setOrganizations(result.data)
      } catch {
        if (!request.signal.aborted) setError(true)
      }
    })()
    return () => request.abort()
  }, [client])

  if (error) return <p role="alert">No se pudieron consultar las organizaciones. Revisa la conexión e inicia sesión nuevamente.</p>
  if (!organizations) return <p role="status">Consultando organizaciones…</p>
  if (!organizations.length) return <p>Tu cuenta todavía no tiene una organización asignada.</p>
  return <ul>{organizations.map(organization => <li key={organization.id}>
    <strong>{organization.name}</strong>
    {organization.aqueducts.length > 0 && <ul>{organization.aqueducts.map(aqueduct => <li key={aqueduct.id}>
      {aqueduct.name}
      {aqueduct.plants.length > 0 && <ul>{aqueduct.plants.map(plant => <li key={plant.id}>{plant.name}</li>)}</ul>}
    </li>)}</ul>}
  </li>)}</ul>
}

function AccountSession({ client }: { client: SupabaseClient }) {
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const { data } = client.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      setReady(true)
    })
    return () => data.subscription.unsubscribe()
  }, [client])
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    setBusy(true)
    setError('')
    try {
      const result = await client.auth.signInWithPassword({
        email: String(fields.get('email') ?? '').trim(), password: String(fields.get('password') ?? ''),
      })
      if (result.error) throw result.error
      form.reset()
    } catch {
      setError('No se pudo iniciar sesión. Verifica tus datos y tu conexión.')
    } finally { setBusy(false) }
  }
  async function signOut() {
    setBusy(true)
    setError('')
    try {
      const result = await client.auth.signOut({ scope: 'local' })
      if (result.error) throw result.error
    } catch {
      setError('No se pudo cerrar la sesión. Para salir de este dispositivo, cierra o recarga la pestaña.')
    } finally { setBusy(false) }
  }
  if (!ready) return <p role="status">Preparando acceso…</p>
  return <>
    {error && <p role="alert" className="error">{error}</p>}
    {session ? <section className="card">
      <div className="section-header"><h2>Mis organizaciones</h2>
        <button disabled={busy} onClick={() => void signOut()}>Cerrar sesión</button>
      </div>
      <Organizations key={session.user.id} client={client} />
    </section> : <form className="card" onSubmit={signIn}>
      <fieldset disabled={busy}>
        <legend>Credenciales de la organización</legend>
        <div className="fields">
          <label>Correo electrónico<input type="email" name="email" autoComplete="username" required /></label>
          <label>Contraseña<input type="password" name="password" autoComplete="current-password" required /></label>
        </div>
      </fieldset>
      <button disabled={busy}>{busy ? 'Ingresando…' : 'Iniciar sesión'}</button>
    </form>}
  </>
}

export default function Account() {
  return <main>
    <Link to="/">Volver a la demostración</Link>
    <h1>Acceso de organizaciones</h1>
    <p>Consulta en línea los acueductos y plantas de las organizaciones que te asignaron. Los registros de la demostración se guardan aparte en este dispositivo.</p>
    {supabase ? <AccountSession client={supabase} /> : <p className="card" role="status">El acceso de organizaciones requiere configurar Supabase con una clave pública.</p>}
  </main>
}
