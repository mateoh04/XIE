import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { Plant } from '../domain/models'
import { configurationRequestKey, savePlantConfiguration } from '../infrastructure/plant-configuration-writer'
import { openSyncTransport } from '../infrastructure/sync-transport'
import type { ActiveVault } from '../infrastructure/vault'

type Snapshot = NonNullable<Awaited<ReturnType<Awaited<ReturnType<typeof openSyncTransport>>['configurationForEditing']>>>

export function PlantConfigurationEditor({ plant, vault }: { plant: Plant; vault: ActiveVault }) {
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const pending = useLiveQuery(async () => Boolean(await vault.database.metadata.get(configurationRequestKey(plant.id))), [vault, plant.id])
  const parameter = snapshot?.parameters.find(item => item.id === selected)

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setMessage('')
    try { await action(controller.signal) } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'No se pudo completar la solicitud.')
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  async function check(signal: AbortSignal) {
    const transport = await openSyncTransport(vault.scope, signal)
    const result = await transport.configurationForEditing(plant.id)
    signal.throwIfAborted()
    setSnapshot(result?.canManage ? result : undefined)
    if (!result?.canManage) setMessage('La edición no está disponible para esta planta con la sesión actual.')
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!snapshot || pending !== false) return
    const fields = new FormData(event.currentTarget)
    const id = parameter?.id ?? crypto.randomUUID()
    void run(async signal => {
      const outcome = await savePlantConfiguration(vault, plant.id, {
        protocolVersion: 1, requestId: crypto.randomUUID(), organizationId: vault.scope.organizationId,
        plantId: plant.id, expectedVersion: snapshot.version, reason: String(fields.get('reason') ?? ''),
        changes: [{
          action: parameter ? 'update' : 'create', id, code: parameter?.code ?? 'p_' + id.replaceAll('-', ''),
          label: String(fields.get('label') ?? ''), unit: String(fields.get('unit') ?? ''),
          required: fields.has('required'), active: fields.has('active'),
          displayOrder: Number(fields.get('order')), productName: String(fields.get('product') ?? ''),
        }],
      }, signal)
      await check(signal)
      setMessage(outcome.status === 'conflict' ? 'La configuración cambió. Revisa la versión vigente.'
        : outcome.status === 'validation_error' ? 'El servidor rechazó los datos. Revisa el formulario.'
        : 'Configuración confirmada y guardada en este dispositivo.')
    })
  }

  return <>
    {!snapshot && <button type="button" disabled={busy} onClick={() => void run(check)}>Verificar permiso de edición</button>}
    {pending && <>
      <p>Hay una solicitud pendiente de confirmar. Reintentar conserva la solicitud original.</p>
      <button type="button" disabled={busy} onClick={() => void run(async signal => {
        const outcome = await savePlantConfiguration(vault, plant.id, undefined, signal)
        await check(signal)
        setMessage(outcome.status === 'conflict' || outcome.status === 'validation_error'
          ? 'La solicitud pendiente no fue aplicada. Revisa la configuración vigente.'
          : 'Configuración confirmada y guardada en este dispositivo.')
      })}>Reintentar solicitud de configuración</button>
    </>}
    {snapshot && pending === false && <>
      <p>Los cambios pueden afectar registros pendientes en otros dispositivos.</p>
      <label>Parámetro para editar<select value={selected} onChange={event => setSelected(event.target.value)} disabled={busy}>
        <option value="">Crear parámetro</option>
        {snapshot.parameters.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      <form key={snapshot.version + ':' + selected} onSubmit={submit}>
        <fieldset disabled={busy}>
          <legend>{parameter ? 'Editar parámetro' : 'Crear parámetro'}</legend>
          <label>Etiqueta<input name="label" defaultValue={parameter?.label} required maxLength={300} /></label>
          <label>Unidad<input name="unit" defaultValue={parameter?.unit} maxLength={100} /></label>
          <label>Orden<input name="order" type="number" min={0} max={9999} defaultValue={parameter?.displayOrder ?? 0} required /></label>
          <label>Producto sugerido<input name="product" defaultValue={parameter?.productName ?? ''} maxLength={300} /></label>
          <label><input type="checkbox" name="required" defaultChecked={parameter?.required} /> Obligatorio</label>
          <label><input type="checkbox" name="active" defaultChecked={parameter?.active ?? true} /> Activo</label>
          <label>Motivo<textarea name="reason" required maxLength={1000} /></label>
          <button>Guardar configuración</button>
        </fieldset>
      </form>
    </>}
    {message && <p role="status">{message}</p>}
  </>
}
