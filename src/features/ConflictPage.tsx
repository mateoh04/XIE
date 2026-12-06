import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useNavigate, useParams } from 'react-router'
import { useStatus } from '../app/Status'
import { useWorkspace, useWorkspacePath } from '../app/WorkspaceContext'
import { isVersionConflict, resolutionInput, resolveConflict } from '../infrastructure/conflict-resolution'
import { activeParameters, editableParameters, parameterSignature } from '../infrastructure/repository'
import { localAggregate } from '../infrastructure/sync-reconciliation'
import type { ResolutionStrategy } from '../infrastructure/sync-state'
import { ActiveVault } from '../infrastructure/vault'
import { ConflictHistory, RecordValues } from './RecordPage'
import { isConfigurationReview, recoverConfiguration, recoveryKey, type RecoveryDecision } from '../infrastructure/configuration-recovery'
import { formatPreciseTime, sameOperationalInstant } from '../domain/time'
import type { Measurement } from '../domain/models'

function readingText(reading?: Measurement) {
  if (!reading) return 'Sin medición'
  return [reading.value.toLocaleString('es-CO', { maximumSignificantDigits: 21, useGrouping: false }) +
    (reading.unit ? ' ' + reading.unit : ' (sin unidad)'), reading.productName, reading.samplingPoint].filter(Boolean).join(' · ')
}

export function ConflictPage() {
  const workspace = useWorkspace()
  const path = useWorkspacePath()
  const navigate = useNavigate()
  const { online } = useStatus()
  const { id = '' } = useParams()
  const db = workspace.database
  const request = useRef<AbortController | undefined>(undefined)
  useEffect(() => () => request.current?.abort(), [id, workspace])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const compared = useLiveQuery(async () => {
    if (!(workspace instanceof ActiveVault)) return null
    const review = await db.syncConflicts.get(id)
    if (!review) return null
    const shadow = (await db.syncRecords.get(id))?.remote ?? review.remote
    const remote = shadow && localAggregate(shadow)
    const log = await db.operationLogs.get(id)
    const parameters = editableParameters(await activeParameters(review.local.log.plantId, db), remote?.measurements ?? [],
      log?.originalRequiredParameterIds)
    const archive = await db.syncConflictArchive.where('entityId').equals(id).sortBy('resolvedAt')
    const version = (await db.plants.get(review.local.log.plantId))?.parameterConfigVersion
    const stored = await db.metadata.get(recoveryKey(id))
    const resume = stored ? (JSON.parse(stored.value) as { decision: RecoveryDecision }).decision : undefined
    return { review, remote, parameters, archive, version, resume }
  }, [workspace, db, id])
  if (compared === undefined) return <p role="status">Cargando comparación…</p>
  if (!compared || !(workspace instanceof ActiveVault)) return <p role="alert">Este registro no tiene un conflicto pendiente.</p>
  const { review, remote, parameters } = compared
  const returnPath = path('/registro/' + id) + '?planta=' + review.local.log.plantId
  const local = review.local
  const differs = remote ? [
    ...(!sameOperationalInstant(local.log.recordedAt, remote.log.recordedAt)
      ? [['Fecha y hora', formatPreciseTime(local.log.recordedAt), formatPreciseTime(remote.log.recordedAt)]] : []),
    ['Responsable', local.log.responsibleName, remote.log.responsibleName],
    ['Mantenimiento', local.log.maintenanceDescription, remote.log.maintenanceDescription],
    ['Observaciones', local.log.notes, remote.log.notes],
  ].filter(([label, a, b]) => label === 'Fecha y hora' || a !== b) : []
  const changedReadings = remote ? [...new Set([...local.measurements, ...remote.measurements].map(item => item.parameterId))]
    .flatMap(id => {
      const a = local.measurements.find(reading => reading.parameterId === id)
      const b = remote.measurements.find(reading => reading.parameterId === id)
      if (a && b && a.value === b.value && a.unit === b.unit && a.parameterVersion === b.parameterVersion &&
          a.productName === b.productName && a.samplingPoint === b.samplingPoint && a.parameterLabel === b.parameterLabel) return []
      const describe = (item?: Measurement) => item ? item.parameterLabel + ' · ' + readingText(item) + ' · v' + item.parameterVersion : readingText()
      return [{ id, label: a?.parameterLabel ?? b?.parameterLabel, a: describe(a), b: describe(b) }]
    }) : []
  const supported = isVersionConflict(review) && remote
  const recovery = isConfigurationReview(review) && compared.version !== undefined
  const signature = parameterSignature(parameters)
  const canResume = compared.resume && compared.resume.remoteVersion === remote?.log.version &&
    compared.resume.catalogVersion === compared.version && compared.resume.signature === signature
  const initialRecovery = resolutionInput(local)
  initialRecovery.readings = Object.fromEntries(parameters.flatMap(parameter => {
    const item = local.measurements.find(reading => reading.parameterId === parameter.id)
    return item && item.parameterLabel === parameter.label && item.parameterVersion === parameter.version &&
      item.unit === parameter.unit ? [[parameter.id, initialRecovery.readings[parameter.id]]] : []
  }))
  const incompatible = isConfigurationReview(review) ? local.measurements.filter(item =>
    !(item.parameterId in initialRecovery.readings)) : []
  const missing = recovery ? parameters.filter(parameter => parameter.required &&
    !local.measurements.some(item => item.parameterId === parameter.id)) : []
  const explanation = review.code === 'not_found' ? 'El registro base no está disponible en el servidor.'
    : review.type === 'configuration_conflict' ? 'El catálogo cambió. Se conservaron las mediciones y sus unidades originales.'
    : review.type === 'authorization_error' ? 'El servidor rechazó la autorización. Comprueba la membresía de este espacio.'
    : review.type === 'validation_error' ? 'El servidor no pudo validar los pendientes.'
    : review.type === 'protocol_error' ? 'No fue posible verificar la respuesta del servidor.'
    : 'Todavía no hay una versión autorizada disponible para comparar.'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if ((!supported && !recovery) || !(workspace instanceof ActiveVault) || request.current) return
    const fields = new FormData(event.currentTarget)
    const strategy = recovery ? 'manual' : fields.get('strategy') as ResolutionStrategy
    const input = supported ? resolutionInput(supported) : initialRecovery
    if (strategy === 'manual') {
      for (const field of ['date', 'time', 'responsibleName', 'notes', 'maintenanceDescription'] as const) {
        input[field] = String(fields.get(field) ?? '')
      }
      input.readings = Object.fromEntries(parameters.map(parameter => [parameter.id, {
        value: String(fields.get('reading:' + parameter.id) ?? ''),
        productName: String(fields.get('product:' + parameter.id) ?? ''),
      }]))
    }
    if (recovery && compared?.version !== undefined) {
      await resumeRecovery({ entityId: id, detectedAt: review.detectedAt, remoteVersion: remote?.log.version,
        catalogVersion: compared.version, signature, reason: String(fields.get('reason') ?? ''), input })
      return
    }
    if (!supported) return
    const abort = new AbortController()
    request.current = abort
    setBusy(true)
    setError('')
    try {
      await resolveConflict(workspace, { entityId: id, expectedVersion: supported.log.version,
        detectedAt: review.detectedAt, strategy, reason: String(fields.get('reason') ?? ''), input,
        expectedParameterSignature: parameterSignature(parameters),
      }, abort.signal)
      if (!abort.signal.aborted) navigate(returnPath)
    } catch (failure) {
      if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : 'No se pudo completar la resolución.')
    } finally {
      request.current = undefined
      if (!abort.signal.aborted) setBusy(false)
    }
  }

  async function resumeRecovery(decision: RecoveryDecision) {
    if (!(workspace instanceof ActiveVault) || request.current) return
    const abort = new AbortController()
    request.current = abort
    setBusy(true)
    setError('')
    try {
      await recoverConfiguration(workspace, decision, abort.signal)
      if (!abort.signal.aborted) navigate(returnPath)
    } catch (failure) {
      if (!abort.signal.aborted) setError(failure instanceof Error ? failure.message : 'No se pudo recuperar la operación.')
    } finally {
      request.current = undefined
      if (!abort.signal.aborted) setBusy(false)
    }
  }

  return <>
    <Link to={returnPath}>Volver al registro</Link>
    <h1>Resolver conflicto</h1>
    {(remote || incompatible.length > 0 || missing.length > 0) && <section className="card comparison">
      <h2>Diferencias para revisar</h2>
      <dl className="parameter-list">
        {incompatible.map(item => {
          const current = parameters.find(parameter => parameter.id === item.parameterId)
          return <div key={'configuration:' + item.parameterId}>
            <dt><strong>{item.parameterLabel}</strong></dt>
            <dd>Medición original: {readingText(item)}</dd>
            <dd>Configuración vigente: {current ? current.label + ' · ' + (current.unit || 'Sin unidad') : 'Parámetro inactivo o no disponible'}</dd>
          </div>
        })}
        {missing.map(parameter => <div key={'required:' + parameter.id}>
          <dt><strong>{parameter.label}</strong></dt><dd>Falta una medición obligatoria · {parameter.unit || 'Sin unidad'}</dd>
        </div>)}
        {[...differs.map(([label, a, b]) => ({ id: label, label, a, b })), ...changedReadings].map(item =>
          <div key={item.id}><dt><strong>{item.label}</strong></dt><dd>Tu registro: {item.a || 'Sin dato'}</dd>
            <dd>Servidor: {item.b || 'Sin dato'}</dd></div>)}
      </dl>
      {!differs.length && !changedReadings.length && !incompatible.length && !missing.length && <p>Sin diferencias en los valores.</p>}
    </section>}
    <details className="card"><summary>Ver registros completos y mediciones compatibles</summary>
    <div className="fields">
      <section className="card"><h2>Tu registro</h2><RecordValues {...local} /></section>
      {remote && <section className="card"><h2>Versión del servidor</h2>
        <p>Versión {remote.log.version}</p><RecordValues {...remote} />
      </section>}
    </div></details>
    {!supported && !recovery && <p role="status">{explanation}
      Los valores y los pendientes siguen guardados. Sincroniza para actualizar la comparación.</p>}
    {supported && <ResolutionForm key={supported.log.version + ':' + review.detectedAt + ':' + parameterSignature(parameters)} initial={resolutionInput(supported)}
      parameters={parameters} submit={submit} disabled={!online || busy} />}
    {recovery && <>
      <p>Catálogo local, versión {compared.version}. Revisa las lecturas anteriores junto con las unidades del formulario.
        Introduce una medición real para las lecturas incompatibles o deja vacías las opcionales.</p>
      {canResume && compared.resume && <button type="button" disabled={!online || busy}
        onClick={() => void resumeRecovery(compared.resume!)}>Reanudar recuperación confirmada</button>}
      <ResolutionForm key={'config:' + compared.version + ':' + signature + ':' + remote?.log.version}
        initial={initialRecovery} parameters={parameters} submit={submit} disabled={!online || busy} recovery />
    </>}
    {!online && <p role="status">Puedes consultar las versiones sin conexión. Conéctate e inicia sesión para resolver.</p>}
    {error && <p role="alert">{error}</p>}
    <ConflictHistory archive={compared.archive} />
  </>
}

function ResolutionForm({ initial, parameters, submit, disabled, recovery = false }: {
  initial: ReturnType<typeof resolutionInput>
  parameters: Awaited<ReturnType<typeof activeParameters>>
  submit: (event: FormEvent<HTMLFormElement>) => Promise<void>
  disabled: boolean
  recovery?: boolean
}) {
  const [strategy, setStrategy] = useState<ResolutionStrategy>(recovery ? 'manual' : 'server')
  const strategyId = useId()
  return <form className="card" onSubmit={submit}>
    <fieldset disabled={disabled}>
      <legend>Decisión de resolución</legend>
      {!recovery && <><label htmlFor={strategyId}>Estrategia</label>
      <select id={strategyId} name="strategy" value={strategy} onChange={event => setStrategy(event.target.value as ResolutionStrategy)}>
        <option value="server">Conservar versión del servidor</option>
        <option value="reapply">Volver a aplicar mi corrección</option>
        <option value="manual">Introducir una nueva corrección</option>
      </select></>}
      <p>Tu intención anterior y su borrador se conservarán en el historial cifrado.
        {strategy !== 'server' && ' La nueva corrección quedará pendiente hasta recibir el acuse del servidor.'}</p>
      {strategy === 'manual' && <div className="fields">
        <label>Fecha de operación<input type="date" name="date" required defaultValue={initial.date} /></label>
        <label>Hora de operación<input type="time" name="time" required defaultValue={initial.time} /></label>
        <label>Responsable<input name="responsibleName" required defaultValue={initial.responsibleName} /></label>
        <label>Observaciones generales<textarea name="notes" defaultValue={initial.notes} /></label>
        <label>Descripción del mantenimiento<textarea name="maintenanceDescription" defaultValue={initial.maintenanceDescription} /></label>
        {parameters.map(parameter => <div key={parameter.id}>
          <label>{parameter.label}{parameter.unit && ' (' + parameter.unit + ')'}
            <input name={'reading:' + parameter.id} inputMode="decimal" required={parameter.required}
              defaultValue={initial.readings[parameter.id]?.value} /></label>
          {parameter.code === 'dosage' && <label>Producto de dosificación
            <input name={'product:' + parameter.id} defaultValue={initial.readings[parameter.id]?.productName ?? parameter.productName} /></label>}
        </div>)}
      </div>}
      <label>Motivo de la resolución<textarea name="reason" required maxLength={1000} /></label>
      <label><input type="checkbox" required /> Revisé la comparación y confirmo mi decisión</label>
      <button>Confirmar resolución</button>
    </fieldset>
  </form>
}
