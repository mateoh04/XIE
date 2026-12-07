import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { useWorkspace, useWorkspacePath } from '../app/WorkspaceContext'
import { useStatus } from '../app/Status'
import { documentCategories, type DocumentEntry } from '../domain/documents'
import { activityFields, bogotaDay, calendarDays, documentDeadlines, shiftMonth, temporalState,
  type Activity, type ActivityFields, type ActivityRequest } from '../domain/obligations'
import { formatTime } from '../domain/time'
import { documentCatalogUpdatedKey, readDocuments, storeDocumentCatalog } from '../infrastructure/documents'
import { mergeActivities, readCalendar, stageActivity, updateCalendar } from '../infrastructure/obligations'
import { openSyncTransport } from '../infrastructure/sync-transport'
import { ActiveVault } from '../infrastructure/vault'
import { findProcedure } from './guidance/catalog'

const labels = {
  overdue: 'Vencida', today: 'Vence hoy', soon: 'Próxima a vencer', future: 'Pendiente futura',
  completed: 'Completada', archived: 'Archivada',
}
const dateText = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeZone: 'UTC' })
const monthText = new Intl.DateTimeFormat('es-CO', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const asCivil = (date: string) => new Date(date + 'T00:00:00Z')
const editableFields = activityFields.strip()
const emptyFields = (day: string): ActivityFields => ({ title: '', description: '', category: 'interna',
  aqueductId: null, plantId: null, dueDate: day, responsible: '', documentId: null, state: 'pending' })
const fictitious = (today: string) => [{ ...emptyFields(today), id: 'demo', title: 'Organizar el archivo de demostración',
  description: 'Actividad ficticia de la demostración.' }]

export function ObligationsPage() {
  const workspace = useWorkspace()
  const db = workspace.database
  const vault = workspace instanceof ActiveVault ? workspace : undefined
  const path = useWorkspacePath()
  const { online } = useStatus()
  const [params] = useSearchParams()
  const suggested = findProcedure(params.get('guia'))
  const [today, setToday] = useState(bogotaDay)
  const [month, setMonth] = useState(today.slice(0, 7))
  const [day, setDay] = useState('')
  const [category, setCategory] = useState('')
  const [origin, setOrigin] = useState('')
  const [filter, setFilter] = useState('')
  const [remote, setRemote] = useState<'ready' | 'unavailable'>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState<{ fields: ActivityFields; item?: Activity; replaces?: string; fromGuide?: boolean }>()
  const [details, setDetails] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => {
    const timer = window.setInterval(() => setToday(bogotaDay()), 30000)
    return () => { window.clearInterval(timer); request.current?.abort() }
  }, [workspace])
  const local = useLiveQuery(() => db.transaction('r', db.metadata, db.aqueducts, db.plants, async () => ({
    calendar: await readCalendar(db), documents: await readDocuments(db) ?? [],
    documentsUpdatedAt: (await db.metadata.get(documentCatalogUpdatedKey))?.value,
    aqueducts: await db.aqueducts.toArray(), plants: await db.plants.toArray(),
  })), [db])

  const refresh = useCallback(async (signal: AbortSignal) => {
    if (!vault || !online) return
    const transport = await openSyncTransport(vault.scope, signal)
    const results = await Promise.allSettled([transport.documents('list'), transport.activities()])
    signal.throwIfAborted()
    const [documents, activities] = results
    if (documents.status === 'fulfilled' && documents.value?.status === 'listed') {
      await storeDocumentCatalog(vault, documents.value.documents)
    }
    if (activities.status === 'fulfilled' && !activities.value) setRemote('unavailable')
    if (activities.status === 'fulfilled' && activities.value?.status === 'listed') {
      const items = activities.value.activities
      await updateCalendar(vault, state => ({ ...state, activities: mergeActivities(state, items), updatedAt: new Date().toISOString() }))
      signal.throwIfAborted()
      setRemote('ready')
    }
    if (results.some(result => result.status === 'rejected' || (result.value && result.value.status !== 'listed'))) {
      throw new Error('No se pudieron actualizar todos los catálogos. La copia local se conserva.')
    }
  }, [vault, online])
  const run = useCallback(async (operation: (signal: AbortSignal) => Promise<void>) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setMessage('')
    try { await operation(controller.signal) }
    catch (error) { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'No se pudo completar la acción.') }
    finally {
      if (request.current === controller) request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }, [])
  useEffect(() => {
    if (online && vault) void run(refresh)
  }, [online, refresh, run, vault])

  const pending = local?.calendar.pending
  const activities = local?.calendar.activities ?? []
  const documents = local?.documents ?? []
  const events = [
    ...documentDeadlines(documents).map(item => ({ ...item, temporal: temporalState(item.date, 'pending', today) })),
    ...(vault ? activities : fictitious(today)).map(item => ({
      id: item.id, title: item.title, category: item.category, plantId: item.plantId, aqueductId: item.aqueductId,
      source: 'manual' as const, date: item.dueDate, temporal: temporalState(item.dueDate, item.state, today),
    })),
  ]
  const visible = events.filter(item => (!category || item.category === category) && (!origin || item.source === origin) &&
    (!filter ? item.temporal !== 'archived' : item.temporal === filter) && (day ? item.date === day : item.date.startsWith(month)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'es-CO'))
  const writable = Boolean(vault && online && remote === 'ready' && !busy)
  const names = (aqueductId: string | null, plantId: string | null) => [
    aqueductId && (local?.aqueducts.find(item => item.id === aqueductId)?.name ?? 'Acueducto histórico'),
    plantId && (local?.plants.find(item => item.id === plantId)?.name ?? 'Planta histórica'),
  ].filter(Boolean).join(' · ')

  async function send(proposal: ActivityRequest, signal: AbortSignal, stage: boolean, replaces?: string) {
    if (!vault) return
    await vault.assertCurrent()
    const transport = await openSyncTransport(vault.scope, signal)
    if (stage) await stageActivity(vault, proposal, replaces)
    signal.throwIfAborted()
    const result = await transport.activities(proposal)
    if (!result) { setRemote('unavailable'); throw new Error('El servidor todavía no admite actividades.') }
    if (result.status === 'conflict' || result.status === 'invalid' || result.status === 'quota') {
      await updateCalendar(vault, state => {
        if (state.pending?.request.requestId !== proposal.requestId) throw new Error('La solicitud local cambió.')
        return { ...state, pending: { request: proposal, conflict: true } }
      })
      if (result.status === 'conflict') await refresh(signal)
      setEditing(undefined)
      setMessage(result.status === 'quota' ? 'Se alcanzó el límite de 500 actividades de la organización.'
        : result.status === 'invalid' ? 'El servidor rechazó los datos. Revisa la intención guardada.'
          : 'La versión cambió en otro dispositivo. Revisa la intención guardada y la versión vigente.')
      return
    }
    if (result.status !== 'saved') throw new Error('No se pudo confirmar la actividad. Se conserva la solicitud.')
    await updateCalendar(vault, state => {
      if (state.pending?.request.requestId !== proposal.requestId) throw new Error('La solicitud local cambió.')
      return { ...state, pending: undefined, activities: mergeActivities(state, [result.activity]) }
    })
    setEditing(undefined)
    setMessage('Actividad guardada.')
  }

  function save(fields: ActivityFields, item?: Activity, replaces?: string) {
    const requestId = crypto.randomUUID()
    void run(signal => send({ id: item?.id ?? requestId, requestId, expectedVersion: item?.version ?? 0, fields }, signal, true, replaces))
  }

  const pendingBase = pending && activities.find(item => item.id === pending.request.id)
  return <>
    <div className="section-header"><h1>Obligaciones</h1>
      {vault && <button disabled={!writable || !!pending} onClick={() => setEditing({ fields: emptyFields(day || today) })}>
        <Plus size={18} aria-hidden="true" />Añadir actividad
      </button>}
    </div>
    <p>Fechas internas de gestión y vencimientos documentales. Las registra la organización.</p>
    {suggested && !editing && <section className="card">
      <h2>Actividad sugerida desde Orientación</h2><p>{suggested.name}</p>
      <p>Revisa los campos e introduce la fecha que acuerde la organización.</p>
      {!online && <p>La creación de actividades requiere conexión.</p>}
      <button type="button" disabled={!writable || !!pending} onClick={() => setEditing({
        fields: { ...emptyFields(''), title: suggested.name, description: suggested.simpleExplanation,
          category: suggested.xieIntegration.documentCategory }, fromGuide: true,
      })}>Revisar actividad sugerida</button>
    </section>}
    {!vault ? <p>Modo demostración · Actividades ficticias.</p> : <section className="card">
      <p>{!online ? 'Sin conexión. Estás consultando la copia local.' : 'La copia local puede estar desactualizada.'}</p>
      <p>Actividades · {local?.calendar.updatedAt ? formatTime(local.calendar.updatedAt) : 'Sin descarga confirmada'}</p>
      <p>Documentos · {local?.documentsUpdatedAt ? formatTime(local.documentsUpdatedAt) : 'Sin fecha de actualización'}</p>
      {online && <button className="button-secondary" disabled={busy} onClick={() => void run(refresh)}>Actualizar calendarios</button>}
      {remote === 'unavailable' && <p>El servidor aún no ofrece actividades remotas. Los vencimientos documentales siguen disponibles.</p>}
    </section>}
    {message && <p role="status">{message}</p>}
    {pending && <section className="card">
      <h2>Actividad pendiente de revisión</h2><p>{pending.request.fields.title}</p>
      {pending.conflict ? <>
        {pendingBase && <details open>
          <summary>Versión vigente {pendingBase.version}</summary>
          <p>{pendingBase.title} · {dateText.format(asCivil(pendingBase.dueDate))} · {labels[temporalState(pendingBase.dueDate, pendingBase.state, today)]}</p>
          <p>{pendingBase.description || 'Sin descripción'} · {pendingBase.responsible || 'Sin responsable declarado'}</p>
          <p>{documentCategories[pendingBase.category]} · {names(pendingBase.aqueductId, pendingBase.plantId) || 'Sin acueducto ni planta'}</p>
          {pendingBase.documentId && <Link to={path('/documentos/' + pendingBase.documentId)}>Documento de la versión vigente</Link>}
        </details>}
        <button disabled={!writable || (pending.request.expectedVersion > 0 && !pendingBase)} onClick={() => {
          setEditing({ fields: pending.request.fields, item: pendingBase, replaces: pending.request.requestId })
        }}>Revisar intención guardada</button>
        <button className="button-secondary" disabled={!writable} onClick={() => void run(async () => {
          if (vault) await updateCalendar(vault, state => state.pending?.request.requestId === pending.request.requestId &&
            state.pending.conflict ? { ...state, pending: undefined } : state)
          setEditing(undefined)
        })}>Descartar intención rechazada</button>
      </> : <button disabled={!writable} onClick={() => void run(signal => send(pending.request, signal, false))}>Reintentar la misma solicitud</button>}
    </section>}
    {editing && local && <ActivityForm key={editing.replaces ?? editing.item?.id ?? 'new'}
      fields={editing.fields} local={local} disabled={!writable} confirmDate={editing.fromGuide}
      cancel={() => setEditing(undefined)} submit={fields => save(fields, editing.item, editing.replaces)} />}
    <section className="card">
      <div className="section-header"><h2>Resumen de la organización</h2></div>
      <dl className="values">
        <div><dt>Pendientes</dt><dd>{events.filter(item => !['archived', 'completed'].includes(item.temporal)).length}</dd></div>
        <div><dt>Vence hoy</dt><dd>{events.filter(item => item.temporal === 'today').length}</dd></div>
        <div><dt>Próximas a vencer</dt><dd>{events.filter(item => item.temporal === 'soon').length}</dd></div>
        <div><dt>Vencidas</dt><dd>{events.filter(item => item.temporal === 'overdue').length}</dd></div>
        <div><dt>Completadas</dt><dd>{events.filter(item => item.temporal === 'completed').length}</dd></div>
      </dl>
      <div className="section-header calendar-header">
        <button type="button" aria-label="Mes anterior" onClick={() => { setMonth(shiftMonth(month, -1)); setDay('') }}><ChevronLeft size={18} /></button>
        <h2 aria-live="polite">{monthText.format(asCivil(month + '-01'))}</h2>
        <button type="button" aria-label="Mes siguiente" onClick={() => { setMonth(shiftMonth(month, 1)); setDay('') }}><ChevronRight size={18} /></button>
      </div>
      <div className="calendar-days" role="group" aria-label="Calendario mensual">
        {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(label => <span key={label}>{label}</span>)}
        {calendarDays(month).map((item, index) => {
          const count = item ? events.filter(event => event.date === item && event.temporal !== 'archived').length : 0
          return item ? <button key={item} type="button" className="button-secondary"
            aria-label={dateText.format(asCivil(item)) + (count ? ' · ' + count + ' eventos' : '')}
            aria-pressed={day === item} aria-current={today === item ? 'date' : undefined}
            onClick={() => setDay(day === item ? '' : item)}>{Number(item.slice(-2))}{count > 0 && <small>{count}</small>}</button>
            : <span key={index} aria-hidden="true" />
        })}
      </div>
      <div className="actions calendar-view">
        <button type="button" className="button-secondary" aria-pressed={day === today}
          onClick={() => { setMonth(today.slice(0, 7)); setDay(today) }}>Hoy</button>
        <button type="button" className="button-secondary" aria-pressed={!day} onClick={() => setDay('')}>Ver todo el mes</button>
      </div>
    </section>
    <section className="card">
      <h2>Agenda{day ? ' · ' + dateText.format(asCivil(day)) : ''}</h2>
      <div className="fields">
        <label>Categoría<select value={category} onChange={event => setCategory(event.target.value)}><option value="">Todas</option>
          {Object.entries(documentCategories).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Origen<select value={origin} onChange={event => setOrigin(event.target.value)}><option value="">Todos</option>
          <option value="document">Vencimiento documental</option><option value="manual">Actividad manual</option></select></label>
        <label>Estado<select value={filter} onChange={event => setFilter(event.target.value)}><option value="">Visibles</option>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
      </div>
      {!visible.length && <p>No hay eventos para estas fechas y filtros.</p>}
      <ul className="parameter-list">{visible.map(event => {
        const key = event.source + ':' + event.id
        const manual = activities.find(item => event.source === 'manual' && item.id === event.id)
        return <li key={key}>
          <strong>{event.title}</strong>
          <span>{dateText.format(asCivil(event.date))}</span>
          <small className="calendar-state" data-state={event.temporal}>{labels[event.temporal]}</small>
          <small>{documentCategories[event.category]} · {event.source === 'document' ? 'Vencimiento documental' : 'Actividad manual'}</small>
          {names(event.aqueductId, event.plantId) && <small>{names(event.aqueductId, event.plantId)}</small>}
          {event.source === 'document' ? <Link to={path('/documentos/' + event.id)}>Abrir documento</Link>
            : <button className="button-secondary" aria-expanded={details === key} onClick={() => setDetails(details === key ? '' : key)}>
              {details === key ? 'Ocultar detalle' : 'Ver detalle'}
            </button>}
          {details === key && event.source === 'manual' && <>
            <p>{manual?.description || (!vault ? 'Actividad ficticia de la demostración.' : 'Sin descripción.')}</p>
            {manual?.responsible && <p>Responsable declarado · {manual.responsible}</p>}
            {manual?.completedAt && <p>Finalización · {formatTime(manual.completedAt)}</p>}
            {manual?.documentId && <Link to={path('/documentos/' + manual.documentId)}>Documento relacionado</Link>}
            {manual && <div className="actions">
              <button disabled={!writable || !!pending} onClick={() => setEditing({ fields: editableFields.parse(manual), item: manual })}>Editar actividad</button>
              {manual.state !== 'archived' && <>
                <button disabled={!writable || !!pending} onClick={() => save({ ...editableFields.parse(manual),
                  state: manual.state === 'completed' ? 'pending' : 'completed' }, manual)}>
                  {manual.state === 'completed' ? 'Reabrir actividad' : 'Completar actividad'}
                </button>
                <button disabled={!writable || !!pending} onClick={() => save({ ...editableFields.parse(manual), state: 'archived' }, manual)}>Archivar actividad</button>
              </>}
              {manual.state === 'archived' && <button disabled={!writable || !!pending} onClick={() =>
                save({ ...editableFields.parse(manual), state: manual.completedAt ? 'completed' : 'pending' }, manual)}>Restaurar actividad</button>}
            </div>}
          </>}
        </li>
      })}</ul>
    </section>
  </>
}

function ActivityForm({ fields, local, disabled, confirmDate, cancel, submit }: {
  fields: ActivityFields; local: { aqueducts: { id: string; name: string }[]; plants: { id: string; aqueductId: string; name: string }[];
    documents: DocumentEntry[] }; disabled: boolean; confirmDate?: boolean; cancel: () => void; submit: (fields: ActivityFields) => void
}) {
  const [aqueductId, setAqueduct] = useState(fields.aqueductId ?? '')
  const [plantId, setPlant] = useState(fields.plantId ?? '')
  const [error, setError] = useState('')
  const [dateConfirmed, setDateConfirmed] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus(); heading.current?.scrollIntoView?.({ block: 'start' }) }, [])
  const plants = local.plants.filter(item => item.aqueductId === aqueductId)
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (disabled) return
    const input = new FormData(event.currentTarget)
    if (confirmDate && !input.has('confirmedDate')) { setError('Confirma la fecha que ingresaste.'); return }
    const result = activityFields.safeParse({ title: input.get('title'), description: input.get('description'),
      category: input.get('category'), dueDate: input.get('dueDate'), responsible: input.get('responsible'),
      documentId: input.get('documentId') || null, aqueductId: aqueductId || null, plantId: plantId || null, state: fields.state,
    })
    if (result.success) submit(result.data)
    else setError('Revisa los campos de la actividad.')
  }
  return <form className="card" aria-labelledby="activity-heading" onSubmit={save}>
    <h2 id="activity-heading" ref={heading} tabIndex={-1}>Datos de la actividad</h2>
    <fieldset disabled={disabled}>
      <div className="fields">
        <label>Título<input name="title" defaultValue={fields.title} required maxLength={160} /></label>
        <label>Fecha límite<input type="date" name="dueDate" defaultValue={fields.dueDate} required
          onChange={() => setDateConfirmed(false)} /></label>
        <label>Categoría<select name="category" defaultValue={fields.category}>{Object.entries(documentCategories)
          .map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label>Responsable declarado<input name="responsible" defaultValue={fields.responsible} maxLength={120} /></label>
        <label>Descripción<textarea name="description" defaultValue={fields.description} maxLength={800} /></label>
        <label>Acueducto<select value={aqueductId} onChange={event => {
          const id = event.target.value
          setAqueduct(id)
          if (!local.plants.some(item => item.id === plantId && item.aqueductId === id)) setPlant('')
        }}>
          <option value="">Sin acueducto</option>
          {aqueductId && !local.aqueducts.some(item => item.id === aqueductId) && <option value={aqueductId}>Acueducto histórico</option>}
          {local.aqueducts.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Planta<select value={plantId} disabled={!aqueductId} onChange={event => setPlant(event.target.value)}>
          <option value="">Sin planta</option>
          {plantId && !plants.some(item => item.id === plantId) && <option value={plantId}>Planta histórica</option>}
          {plants.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label>Documento relacionado<select name="documentId" defaultValue={fields.documentId ?? ''}>
          <option value="">Sin documento</option>
          {fields.documentId && !local.documents.some(item => item.id === fields.documentId) &&
            <option value={fields.documentId}>Documento no disponible en la copia local</option>}
          {local.documents.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
      </div>
      {confirmDate && <label><input type="checkbox" name="confirmedDate" required checked={dateConfirmed}
        onChange={event => setDateConfirmed(event.target.checked)} />Confirmo la fecha que ingresé</label>}
      {error && <p role="alert">{error}</p>}
      <div className="actions"><button>Guardar actividad</button>
        <button type="button" className="button-secondary" onClick={cancel}>Cancelar</button></div>
    </fieldset>
  </form>
}
