import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { z } from 'zod'
import type { Measurement, Parameter, Scope } from '../domain/models'
import { localTime } from '../domain/time'
import type { LogInput } from '../domain/validation'
import type { Draft, XieDatabase } from '../infrastructure/database'
import { useWorkspace, useWorkspacePath } from '../app/WorkspaceContext'
import { activeParameters, editableParameters, getRecord, parameterSignature, saveLog, scopeOf } from '../infrastructure/repository'
import { demoOperator } from '../infrastructure/seed'
import { classifyStorageError, StorageFault } from '../infrastructure/storage-diagnostics'

const signatureEntries = z.array(z.tuple([
  z.string(), z.string(), z.string(), z.string(), z.number(), z.boolean(), z.string().nullable(),
]))

function originalReadings(draft: Draft, parameters: Parameter[]) {
  let entries: unknown
  try { entries = JSON.parse(draft.parameterSignature) } catch { entries = null }
  const result = signatureEntries.safeParse(entries)
  const originals = new Map(result.success ? result.data.map(entry => [entry[0], entry] as const) : [])
  return Object.entries(draft.input.readings).map(([id, reading]) => {
    const original = originals.get(id)
    const current = parameters.find(parameter => parameter.id === id)
    const compatible = !!original && !!current && current.code === original[1] && current.label === original[2] &&
      current.unit === original[3] && current.version === original[4]
    return { id, reading, original, current, compatible }
  })
}

async function prepare(db: XieDatabase, scope: Scope, id: string | undefined, authenticated: boolean) {
  const record = id ? await getRecord(id, db) : null
  if (id && !record) throw new Error('Registro no encontrado.')
  const log = record?.log
  const selection = log ? scopeOf(log) : scope
  const draftId = id ? 'correction:' + id : 'new:' + scope.plantId
  const [parameters, draft, organization, aqueduct, plant] = await Promise.all([
    activeParameters(selection.plantId, db), db.drafts.get(draftId), db.organizations.get(selection.organizationId),
    db.aqueducts.get(selection.aqueductId), db.plants.get(selection.plantId),
  ])
  if (plant?.available === false) throw new Error('Esta planta se conserva para consulta histórica.')
  const available = editableParameters(parameters, record?.measurements ?? [], log?.originalRequiredParameterIds)
  const [date, time] = localTime(log ? new Date(log.recordedAt) : undefined).split('T')
  const readings: LogInput['readings'] = Object.fromEntries(record?.measurements.map(item => [
    item.parameterId, { value: item.value.toLocaleString('es-CO', { maximumSignificantDigits: 21, useGrouping: false }), productName: item.productName },
  ]) ?? [])
  const initial: Draft = {
    id: draftId, expectedVersion: log?.version, reason: '', parameterSignature: parameterSignature(available),
    input: { ...selection, date, time, responsibleName: log?.responsibleName ?? (authenticated ? '' : demoOperator),
      notes: log?.notes ?? '', maintenanceDescription: log?.maintenanceDescription ?? '', readings },
  }
  return { available, initial, draft, historical: record?.measurements ?? [],
    context: [organization?.name, aqueduct?.name, plant?.name].filter(Boolean).join(' / ') }
}

export function LogFormPage({ scope }: { scope: Scope }) {
  const workspace = useWorkspace()
  const { id } = useParams()
  const { organizationId, aqueductId, plantId } = scope
  const pageKey = id ?? plantId
  const [loaded, setLoaded] = useState<{ key: string; data: Awaited<ReturnType<typeof prepare>> }>()
  const [error, setError] = useState<{ key: string; message: string }>()
  useEffect(() => {
    let ignore = false
    void prepare(workspace.database, { organizationId, aqueductId, plantId }, id, Boolean(workspace.scope)).then(
      data => { if (!ignore) setLoaded({ key: pageKey, data }) },
      failure => { if (!ignore) setError({ key: pageKey, message: failure.message }) },
    )
    return () => { ignore = true }
  }, [workspace, organizationId, aqueductId, plantId, id, pageKey])
  if (error?.key === pageKey) return <p role="alert">{error.message}</p>
  if (loaded?.key !== pageKey) return <p role="status">Preparando formulario…</p>
  return <LogForm key={pageKey} id={id} {...loaded.data} />
}

function LogForm({ id, initial, draft, available, historical, context }: {
  id?: string; initial: Draft; draft?: Draft; available: Parameter[]; historical: Measurement[]; context: string
}) {
  const workspace = useWorkspace()
  const path = useWorkspacePath()
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  const [form, setForm] = useState(draft ?? initial)
  const [error, setError] = useState('')
  const [errorCode, setErrorCode] = useState('')
  const [saving, setSaving] = useState(false)
  const [draftState, setDraftState] = useState(draft ? 'Borrador recuperado' : '')
  const [draftUnsafe, setDraftUnsafe] = useState(false)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const latest = useRef(form)
  const savingRef = useRef(false)
  const navigate = useNavigate()
  const suffix = '?planta=' + form.input.plantId
  const stale = form.expectedVersion !== initial.expectedVersion
  const currentSignature = useLiveQuery(async () => {
    const parameters = await activeParameters(initial.input.plantId, workspace.database)
    const log = id ? await workspace.database.operationLogs.get(id) : undefined
    return parameterSignature(editableParameters(parameters, historical, log?.originalRequiredParameterIds))
  }, [initial.input.plantId, workspace.database, historical, id])
  const draftFromOlderCatalog = form.parameterSignature !== initial.parameterSignature
  const changedConfiguration = draftFromOlderCatalog ||
    (currentSignature !== undefined && form.parameterSignature !== currentSignature)
  const reviewDraft = draftFromOlderCatalog && currentSignature === initial.parameterSignature
  const original = reviewDraft ? originalReadings(form, available) : []
  useEffect(() => {
    if (!draftUnsafe && !saving) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [draftUnsafe, saving])

  function persist(draft: Draft) {
    const next = { ...draft, writeId: crypto.randomUUID() }
    latest.current = next
    setForm(next)
    setDraftUnsafe(true)
    setDraftState('Guardando borrador…')
    queue.current = queue.current.then(async () => {
      if (latest.current !== next) return
      try {
        await workspace.commit(() => workspace.database.drafts.put(next), 'draft')
        if (latest.current === next) {
          setDraftUnsafe(false)
          setDraftState('Borrador guardado en este dispositivo')
        }
      } catch {
        if (latest.current === next) setDraftState('No se pudo guardar el borrador. Revisa el almacenamiento.')
      }
    })
  }

  function field(key: keyof Pick<LogInput, 'date' | 'time' | 'responsibleName' | 'notes' | 'maintenanceDescription'>, value: string) {
    const current = latest.current
    persist({ ...current, input: { ...current.input, [key]: value } })
  }

  function reading(parameter: Parameter, key: 'value' | 'productName', value: string) {
    const current = latest.current
    const existing = current.input.readings[parameter.id] ?? { value: '', productName: parameter.productName }
    persist({ ...current, input: { ...current.input, readings: {
      ...current.input.readings, [parameter.id]: { ...existing, [key]: value },
    } } })
  }

  async function updateDraft() {
    if (savingRef.current || !reviewDraft) return
    savingRef.current = true
    setSaving(true)
    setError('')
    const before = latest.current
    const next: Draft = stale ? { ...initial, writeId: crypto.randomUUID() }
      : { ...before, writeId: crypto.randomUUID(), parameterSignature: initial.parameterSignature,
        input: { ...before.input, readings: Object.fromEntries(original.filter(item => item.compatible)
          .map(item => [item.id, item.reading])) } }
    const db = workspace.database
    try {
      await queue.current
      await workspace.commit(() => db.transaction('rw', db.drafts, db.plantParameters, db.operationLogs, async () => {
        const stored = await db.drafts.get(before.id)
        const log = id ? await db.operationLogs.get(id) : undefined
        const configuration = editableParameters(await activeParameters(initial.input.plantId, db), historical,
          log?.originalRequiredParameterIds)
        if (!stored || stored.writeId !== before.writeId || stored.parameterSignature !== before.parameterSignature ||
            log?.version !== initial.expectedVersion || parameterSignature(configuration) !== next.parameterSignature) {
          throw new Error('El borrador o la configuración cambió. Vuelve a abrir el formulario.')
        }
        await db.drafts.add({ ...stored, id: 'archive:' + crypto.randomUUID() })
        await db.drafts.put(next)
      }), 'draft')
      latest.current = next
      setForm(next)
      setDraftState('Borrador actualizado. Completa las mediciones que correspondan.')
    } catch {
      setError('No se pudo actualizar el borrador. Vuelve a abrir el formulario.')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (savingRef.current || stale || changedConfiguration) return
    savingRef.current = true
    setSaving(true)
    setError('')
    setErrorCode('')
    try {
      await queue.current
      const current = latest.current
      const log = await workspace.commit(() => saveLog(workspace.database, current.input, {
        draft: current.writeId ? { id: current.id, writeId: current.writeId } : undefined,
        expectedParameterSignature: current.parameterSignature,
        correction: id ? { id, expectedVersion: current.expectedVersion!, reason: current.reason } : undefined,
        actorId: workspace.scope?.userId,
      }), 'form')
      if (mounted.current) navigate(path('/registro/' + log.id) + suffix, { replace: true })
    } catch (failure) {
      const diagnostic = classifyStorageError(failure)
      setErrorCode(diagnostic.name + ':' + diagnostic.code)
      setError(failure instanceof StorageFault ? failure.message
        : diagnostic.code === 'DEXIE_QUOTA' ? 'No hay espacio suficiente. El registro no se guardó.'
          : 'No se pudo confirmar el guardado. Revisa el espacio antes de volver a intentarlo.')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return <>
    <Link to={path(id ? '/registro/' + id : '/') + suffix}>Volver</Link>
    <h1>{id ? 'Corregir registro' : 'Nuevo registro'}</h1>
    <form noValidate onSubmit={save}>
      <fieldset className="card" disabled={saving || stale || changedConfiguration}>
        <legend>Información general</legend>
        <p>{context}</p>
        <div className="fields">
          <label>Fecha de operación<input required type="date" value={form.input.date} onChange={event => field('date', event.target.value)} /></label>
          <label>Hora de operación<input required type="time" value={form.input.time} onChange={event => field('time', event.target.value)} /></label>
          <label>Responsable<input required value={form.input.responsibleName} onChange={event => field('responsibleName', event.target.value)} /></label>
        </div>
      </fieldset>
      <fieldset className="card" disabled={saving || stale || changedConfiguration}>
        <legend>Parámetros operativos</legend>
        <div className="fields">
          {!draftFromOlderCatalog && available.map(parameter => {
            const item = form.input.readings[parameter.id]
            return <div className="reading" key={parameter.id}>
              <label>{parameter.label}{parameter.unit && ' (' + parameter.unit + ')'}
                <input inputMode="decimal" required={parameter.required} value={item?.value ?? ''}
                  onChange={event => reading(parameter, 'value', event.target.value)} />
              </label>
              {parameter.code === 'dosage' && <label>Producto de dosificación
                <input required={Boolean(item?.value.trim())} value={item?.productName ?? parameter.productName ?? ''}
                  onChange={event => reading(parameter, 'productName', event.target.value)} />
              </label>}
            </div>
          })}
        </div>
        {!available.length && <p>Esta planta no tiene parámetros configurados.</p>}
      </fieldset>
      <fieldset className="card" disabled={saving || stale || changedConfiguration}>
        <legend>Actividades y observaciones</legend>
        <div className="fields">
          <label>Descripción del mantenimiento<textarea value={form.input.maintenanceDescription} onChange={event => field('maintenanceDescription', event.target.value)} /></label>
          <label>Observaciones generales<textarea value={form.input.notes} onChange={event => field('notes', event.target.value)} /></label>
          {id && <label>Motivo de la corrección<textarea required value={form.reason}
            onChange={event => persist({ ...latest.current, reason: event.target.value })} /></label>}
        </div>
      </fieldset>
      {error && <p className="error" role="alert" data-storage-error={errorCode}>{error}</p>}
      {(stale || changedConfiguration) && <div className="error" role="alert">
        <p>El borrador corresponde a una versión anterior. Puedes consultar la versión vigente antes de reemplazar el borrador.</p>
        {stale && !changedConfiguration && <button type="button" onClick={() => {
          if (window.confirm('¿Reemplazar el borrador con la versión vigente?')) persist(initial)
        }}>Cargar versión vigente</button>}
        {changedConfiguration && <p>La configuración de la planta cambió. El borrador conserva tus datos y queda pendiente de revisión.</p>}
        {changedConfiguration && !reviewDraft && !stale && <p>Vuelve a abrir el formulario para comparar el borrador con la configuración vigente.</p>}
        {reviewDraft && <div>
          {original.some(item => !item.compatible) && <ul>{original.filter(item => !item.compatible).map(item =>
            <li key={item.id}><strong>{item.original?.[2] ?? 'Parámetro anterior'}</strong> · {item.reading.value} {item.original?.[3]}.
              {' '}{item.current ? `Configuración vigente: ${item.current.label} (${item.current.unit || 'sin unidad'}).` : 'Parámetro inactivo.'}</li>)}</ul>}
          <p>{stale
            ? 'El registro también cambió. Al confirmar, se archiva el borrador original y se abre la versión vigente del registro.'
            : 'Al confirmar, se archiva el borrador original y se mantienen las lecturas compatibles. Ingresa una medición real si necesitas reemplazar una lectura.'}</p>
          <button type="button" disabled={saving} onClick={() => void updateDraft()}>Actualizar borrador y archivar el original</button>
        </div>}
      </div>}
      <div className="actions">
        <button disabled={saving || stale || changedConfiguration}>{saving ? 'Guardando…' : id ? 'Guardar corrección' : 'Guardar registro'}</button>
        <span role="status">{draftState}</span>
      </div>
    </form>
  </>
}
