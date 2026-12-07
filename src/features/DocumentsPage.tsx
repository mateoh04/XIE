import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Building2, ClipboardList, Droplets, FilePlus, FileText, Leaf, ShieldCheck } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useWorkspace, useWorkspacePath } from '../app/WorkspaceContext'
import { useStatus } from '../app/Status'
import { documentCategories, documentFields, prepareDocument, verifyDocumentContent, type DocumentCreation,
  type DocumentEntry, type DocumentFields } from '../domain/documents'
import { documentCopyKey, readDocuments, readPendingDocument, releaseDocumentCopy, rememberDocumentCreation,
  storeDocumentCatalog, storeDocumentCopy } from '../infrastructure/documents'
import { openSyncTransport } from '../infrastructure/sync-transport'
import { ActiveVault } from '../infrastructure/vault'
import { formatTime } from '../domain/time'

const demo = [
  { id: 'filtros', title: 'Ejemplo de limpieza de filtros', name: 'ejemplo-filtros.png', category: 'interna', description: 'Ficha ficticia de mantenimiento.' },
  { id: 'informe', title: 'Ejemplo de informe de operación', name: 'ejemplo-informe.png', category: 'informes', description: 'Resumen ilustrativo de operación.' },
] as const
const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es-CO')
const titleOf = (item: { category: keyof typeof documentCategories }) => documentCategories[item.category]
const categoryIcons = {
  control: ShieldCheck, ambiental: Leaf, calidad: Droplets, distrital: Building2, interna: ClipboardList, informes: FileText,
}
const documentDateDisplay = new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeZone: 'UTC' })
const displayDocumentDate = (value: string | null) => value
  ? documentDateDisplay.format(new Date(value + 'T00:00:00Z')) : 'Sin fecha'

function demoFile(item: typeof demo[number]) {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 220
  const drawing = canvas.getContext('2d')
  if (!drawing) throw new Error('No se pudo crear el ejemplo de demostración.')
  drawing.fillStyle = '#F6F4ED'
  drawing.fillRect(0, 0, canvas.width, canvas.height)
  drawing.fillStyle = '#163F35'
  drawing.font = 'bold 22px sans-serif'
  drawing.fillText('XIE · DEMOSTRACIÓN', 24, 50)
  drawing.font = '26px sans-serif'
  drawing.fillText(item.title, 24, 110)
  drawing.font = '18px sans-serif'
  drawing.fillText(item.description, 24, 156)
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob)
    else reject(new Error('No se pudo crear el ejemplo de demostración.'))
  }, 'image/png'))
}

export function DocumentsPage() {
  const workspace = useWorkspace()
  const path = useWorkspacePath()
  const { online } = useStatus()
  const { id } = useParams()
  const [params] = useSearchParams()
  const vault = workspace instanceof ActiveVault ? workspace : undefined
  const db = workspace.database
  const [network, setNetwork] = useState<'ready' | 'unavailable'>()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [editTarget, setEditTarget] = useState<string>()
  const editing = editTarget === (id ?? 'new')
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState(() => {
    const selected = params.get('categoria') ?? ''
    return Object.hasOwn(documentCategories, selected) ? selected : ''
  })
  const [status, setStatus] = useState('active')
  const [availability, setAvailability] = useState('')
  const action = useRef<AbortController | null>(null)
  const urls = useRef(new Set<string>())
  useEffect(() => {
    const active = urls.current
    return () => {
      action.current?.abort()
      active.forEach(url => URL.revokeObjectURL(url))
      active.clear()
    }
  }, [workspace])

  const local = useLiveQuery(async () => ({
    catalog: await readDocuments(db), pending: await readPendingDocument(db),
    copies: new Set(await db.metadata.where('key').startsWith('documents:copy:').primaryKeys()),
    aqueducts: await db.aqueducts.toArray(), plants: await db.plants.toArray(),
  }), [db])

  useEffect(() => {
    if (!online || !vault) return
    const controller = new AbortController()
    void (async () => {
      const transport = await openSyncTransport(vault.scope, controller.signal)
      const response = await transport.documents('list')
      controller.signal.throwIfAborted()
      if (!response) { setNetwork('unavailable'); return }
      if (response.status !== 'listed') throw new Error('No se pudo consultar el catálogo autorizado.')
      await storeDocumentCatalog(vault, response.documents)
      if (!controller.signal.aborted) setNetwork('ready')
    })().catch(() => { if (!controller.signal.aborted) setMessage('No se pudo actualizar el catálogo. Los datos locales siguen disponibles.') })
    return () => controller.abort()
  }, [online, vault])

  function deliver(blob: Blob, name: string) {
    const url = URL.createObjectURL(blob)
    urls.current.add(url)
    const link = globalThis.document.createElement('a')
    link.href = url
    link.download = name
    link.rel = 'noopener'
    link.click()
    window.setTimeout(() => { URL.revokeObjectURL(url); urls.current.delete(url) }, 15000)
  }

  async function run(operation: (signal: AbortSignal) => Promise<void>) {
    if (action.current) return
    const controller = new AbortController()
    action.current = controller
    setBusy(true)
    setMessage('')
    try { await operation(controller.signal) }
    catch (error) { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'No se pudo completar la acción.') }
    finally {
      action.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  async function refresh(signal: AbortSignal) {
    if (!vault || !online) return
    const transport = await openSyncTransport(vault.scope, signal)
    const result = await transport.documents('list')
    if (!result) { setNetwork('unavailable'); return }
    if (result.status !== 'listed') throw new Error('No se pudo consultar el catálogo autorizado.')
    await storeDocumentCatalog(vault, result.documents)
    setNetwork('ready')
  }

  async function submit(fields: DocumentFields, file: File | undefined, signal: AbortSignal, existing?: DocumentEntry) {
    if (!vault || !online) return
    const transport = await openSyncTransport(vault.scope, signal)
    let request: DocumentCreation | undefined
    if (!existing) {
      if (file) {
        request = await prepareDocument(file, fields)
        signal.throwIfAborted()
        await rememberDocumentCreation(vault, request)
      } else request = await readPendingDocument(db)
      if (!request) throw new Error('Selecciona un archivo.')
    }
    signal.throwIfAborted()
    const result = existing
      ? await transport.documents('update', { id: existing.id, expectedVersion: existing.version, fields })
      : await transport.documents('create', request)
    if (!result) { setNetwork('unavailable'); throw new Error('La gestión remota no está disponible. La solicitud se conserva.') }
    if (result.status === 'saved' && result.document.id !== (existing?.id ?? request?.id)) throw new Error('No se pudo verificar la confirmación.')
    if (result.status === 'saved' && request) await verifyDocumentContent(result.document, request.content)
    if (result.status === 'saved' || result.status === 'conflict' || result.status === 'invalid' || result.status === 'quota') {
      const catalog = await transport.documents('list')
      if (catalog?.status !== 'listed') throw new Error('No se pudo actualizar el catálogo. La solicitud de carga se conserva.')
      signal.throwIfAborted()
      await storeDocumentCatalog(vault, catalog.documents,
        result.status === 'saved' || result.status === 'invalid' || result.status === 'quota' ? request?.id : undefined)
    }
    if (result.status === 'conflict') throw new Error('Los metadatos cambiaron en otro dispositivo. Revisa la versión vigente.')
    if (result.status === 'quota') throw new Error('Se alcanzó el límite documental de la organización.')
    if (result.status === 'invalid') throw new Error('El servidor rechazó el archivo o los metadatos. Revisa el formato y los datos.')
    if (result.status !== 'saved') throw new Error('No se pudo confirmar el cambio.')
    setEditTarget(undefined)
    setMessage('Documento guardado.')
  }

  const entries = vault ? local?.catalog ?? [] : demo
  const document = entries.find(item => item.id === id)
  const remoteDocument = document && 'sha256' in document ? document : undefined
  const hasCopy = (item: { id: string }) => !vault || local?.copies.has(documentCopyKey(item.id)) === true
  const canWrite = Boolean(vault && online && network === 'ready')
  const visible = entries.filter(item => (!category || item.category === category) &&
    (!status || ('archived' in item && item.archived) === (status === 'archived')) &&
    (!availability || hasCopy(item) === (availability === 'offline')) &&
    normalize([item.title, item.name, item.description].join(' ')).includes(normalize(search.trim())))

  async function download(item: DocumentEntry, signal: AbortSignal, keep: boolean) {
    if (!vault) return
    const cached = (await db.metadata.get(documentCopyKey(item.id)))?.value
    let content = cached
    if (!content) {
      const transport = await openSyncTransport(vault.scope, signal)
      const result = await transport.documents('download', { id: item.id })
      if (result?.status !== 'downloaded' || result.id !== item.id) throw new Error('No se pudo descargar el archivo autorizado.')
      content = result.content
    }
    const bytes = await verifyDocumentContent(item, content)
    signal.throwIfAborted()
    if (!vault.isUsable()) return
    if (keep) { await storeDocumentCopy(vault, item.id, content); setMessage('Copia disponible sin conexión.') }
    else deliver(new Blob([bytes], { type: 'application/octet-stream' }), item.name)
  }

  return <>
    <div className="section-header"><h1>Documentos</h1>
      {!id && canWrite && !local?.pending && !editing && <button onClick={() => setEditTarget('new')}><FilePlus size={18} />Añadir documento</button>}
    </div>
    {!vault && <p>Catálogo ilustrativo de demostración con documentos ficticios.</p>}
    {vault && online && <button className="button-secondary" disabled={busy} onClick={() => void run(refresh)}>Actualizar catálogo</button>}
    {network === 'unavailable' && <p role="status">Este servidor todavía no ofrece la gestión documental. Puedes consultar las copias locales.</p>}
    {message && <p role="status">{message}</p>}
    {vault && local?.pending && <section className="card">
      <p>Hay una carga pendiente de comprobar. El reintento conserva la solicitud original.</p>
      <button disabled={!canWrite || busy} onClick={() => void run(signal => submit(local.pending!.fields, undefined, signal))}>Reintentar carga</button>
    </section>}
    {id ? <>
      <Link to={path('/documentos')}>Volver a Documentos</Link>
      {!document ? <p>{vault && !local ? 'Cargando catálogo…' : 'Documento no encontrado en el catálogo local.'}</p> : <section className="card">
        <h2>{document.title}</h2><p>{titleOf(document)}</p><p>{document.description}</p><p>{document.name}</p>
        {remoteDocument && <dl className="values">
          <div><dt>Estado</dt><dd>{remoteDocument.archived ? 'Archivado' : 'Activo'}</dd></div>
          <div><dt>Versión</dt><dd>{remoteDocument.version}</dd></div>
          <div><dt>Actualización</dt><dd>{formatTime(remoteDocument.updatedAt)}</dd></div>
          {remoteDocument.aqueductId && <div><dt>Acueducto</dt><dd>{local?.aqueducts.find(item => item.id === remoteDocument.aqueductId)?.name ?? 'Vínculo histórico'}</dd></div>}
          {remoteDocument.plantId && <div><dt>Planta</dt><dd>{local?.plants.find(item => item.id === remoteDocument.plantId)?.name ?? 'Vínculo histórico'}</dd></div>}
          <div><dt>Fecha del documento</dt><dd>{displayDocumentDate(remoteDocument.documentDate)}</dd></div>
          <div><dt>Vencimiento</dt><dd>{displayDocumentDate(remoteDocument.expiresOn)}</dd></div>
          <div><dt>Tamaño</dt><dd>{Math.ceil(remoteDocument.size / 1024)} KiB</dd></div>
        </dl>}
        <p>{hasCopy(document) ? 'Disponible sin conexión' : 'Archivo disponible en línea'}</p>
        <p>Los archivos descargados fuera de XIE quedan fuera del cifrado de la bóveda.</p>
        <div className="actions">
          <button disabled={busy || (!hasCopy(document) && !canWrite)} onClick={() => void run(async signal => {
            if (remoteDocument) await download(remoteDocument, signal, false)
            else if (!('sha256' in document)) {
              const file = await demoFile(document)
              signal.throwIfAborted()
              deliver(file, document.name)
            }
          })}>Descargar archivo</button>
          {remoteDocument && (hasCopy(document)
            ? <button className="button-secondary" disabled={busy} onClick={() => void run(async () => {
              if (vault) await releaseDocumentCopy(vault, remoteDocument.id)
            })}>Liberar copia local</button>
            : <button className="button-secondary" disabled={busy || !canWrite}
              onClick={() => void run(signal => download(remoteDocument, signal, true))}>Guardar para consultar sin conexión</button>)}
          {remoteDocument && canWrite && !editing && <button onClick={() => setEditTarget(remoteDocument.id)}>Editar metadatos</button>}
        </div>
      </section>}
    </> : <>
      <section className="card"><h2>Categorías</h2><ul className="document-categories">
        {(Object.keys(documentCategories) as (keyof typeof documentCategories)[]).map(key => {
          const Icon = categoryIcons[key]
          return <li key={key}><button className="button-secondary" aria-pressed={category === key} onClick={() => setCategory(key)}>
            <Icon size={17} aria-hidden="true" /><span>{documentCategories[key]}</span>
            <strong>{entries.filter(item => item.category === key).length}</strong>
          </button></li>
        })}
      </ul></section>
      <section className="card"><h2>{search || category || availability || status !== 'active' ? 'Resultados' : 'Documentos recientes'}</h2>
        <div className="fields">
          <label>Buscar documentos<input type="search" value={search} onChange={event => setSearch(event.target.value)} /></label>
          <label>Categoría<select value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">Todas</option>{Object.entries(documentCategories).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
          </select></label>
          <label>Estado<select value={status} onChange={event => setStatus(event.target.value)}>
            <option value="">Todos</option><option value="active">Activos</option><option value="archived">Archivados</option>
          </select></label>
          <label>Disponibilidad<select value={availability} onChange={event => setAvailability(event.target.value)}>
            <option value="">Todas</option><option value="offline">Sin conexión</option><option value="remote">En línea</option>
          </select></label>
        </div>
        {visible.length ? <ul className="record-list document-list">{visible.map(item => <li key={item.id}>
          <Link to={path('/documentos/' + item.id)}><FileText aria-hidden="true" size={19} />
            <div><strong>{item.title}</strong><span>{item.name} · {titleOf(item)}</span></div>
            <span className="document-availability">{hasCopy(item) ? 'Sin conexión' : 'En línea'}</span></Link>
        </li>)}</ul> : <p>No hay documentos para estos filtros.</p>}
      </section>
    </>}
    {editing && canWrite && (!id || remoteDocument) && <DocumentForm key={remoteDocument ? remoteDocument.id + ':' + remoteDocument.version : 'new'}
      item={remoteDocument} busy={busy} cancel={() => setEditTarget(undefined)} submit={(data, file) =>
        void run(signal => submit(data, file, signal, remoteDocument))} />}
  </>
}

export function DocumentForm({ item, busy, submit, cancel }: { item?: DocumentEntry; busy: boolean
  submit: (fields: DocumentFields, file?: File) => void; cancel: () => void }) {
  const { database: db } = useWorkspace()
  const [association, setAssociation] = useState({ aqueductId: item?.aqueductId ?? '', plantId: item?.plantId ?? '' })
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
    heading.current?.scrollIntoView?.({ block: 'start' })
  }, [])
  const catalog = useLiveQuery(() => db.transaction('r', db.aqueducts, db.plants, async () => ({
    aqueducts: await db.aqueducts.toArray(), plants: await db.plants.toArray(),
  })), [db])
  const plants = catalog?.plants.filter(entry => entry.aqueductId === association.aqueductId)
  const missingAqueduct = association.aqueductId && !catalog?.aqueducts.some(entry => entry.id === association.aqueductId)
  const missingPlant = association.plantId && !plants?.some(entry => entry.id === association.plantId)

  function changeAqueduct(aqueductId: string) {
    if (!catalog) return
    setAssociation(previous => previous.aqueductId === aqueductId ? previous : ({
      aqueductId,
      plantId: catalog.plants.some(entry => entry.id === previous.plantId && entry.aqueductId === aqueductId)
        ? previous.plantId : '',
    }))
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !catalog) return
    const data = new FormData(event.currentTarget)
    const optional = (name: string) => String(data.get(name) ?? '') || null
    const result = documentFields.safeParse({ title: data.get('title'), category: data.get('category'), description: data.get('description'),
      aqueductId: association.aqueductId || null, plantId: association.plantId || null,
      documentDate: optional('date'), expiresOn: optional('expires'),
      archived: data.has('archived'),
    })
    if (!result.success) { setError('Revisa los metadatos del documento.'); return }
    const file = data.get('file')
    setError('')
    submit(result.data, file instanceof File ? file : undefined)
  }
  return <form className="card document-form" aria-labelledby="document-form-heading" onSubmit={save}>
    <h2 ref={heading} id="document-form-heading" tabIndex={-1}>{item ? 'Editar metadatos' : 'Añadir documento'}</h2>
    {!catalog && <p role="status">Cargando acueductos y plantas…</p>}
    {catalog && (missingAqueduct || missingPlant) && <p role="status">
      El catálogo local no incluye todos los vínculos guardados. Se conservan al editar, a menos que cambies la asociación.
    </p>}
    <fieldset disabled={busy} aria-label="Metadatos del documento">
    <div className="fields">
      <label>Título<input name="title" required maxLength={200} defaultValue={item?.title} /></label>
      <label>Categoría<select name="category" defaultValue={item?.category ?? 'interna'}>
        {Object.entries(documentCategories).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
      </select></label>
      <label>Descripción<textarea name="description" maxLength={2000} defaultValue={item?.description} /></label>
      <label>Acueducto<select name="aqueduct" value={association.aqueductId} disabled={!catalog} onChange={event => changeAqueduct(event.target.value)}>
        <option value="">Sin acueducto</option>
        {missingAqueduct && <option value={association.aqueductId}>{catalog ? 'Acueducto histórico' : 'Acueducto guardado'}</option>}
        {catalog?.aqueducts.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label>
      <label>Planta<select name="plant" value={association.plantId} disabled={!catalog || !association.aqueductId}
        onChange={event => {
          const plantId = event.target.value
          setAssociation(previous => ({ ...previous, plantId }))
        }}>
        <option value="">Sin planta</option>
        {missingPlant && <option value={association.plantId}>{catalog ? 'Planta histórica' : 'Planta guardada'}</option>}
        {plants?.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </select></label>
      <label>Fecha del documento<input type="date" name="date" defaultValue={item?.documentDate ?? ''} /></label>
      <label>Fecha de vencimiento<input type="date" name="expires" defaultValue={item?.expiresOn ?? ''} /></label>
      {item ? <label><input type="checkbox" name="archived" defaultChecked={item.archived} />Archivado</label>
        : <label>Archivo · máximo 2 MiB<input name="file" type="file" required accept=".pdf,.xlsx,.docx,.jpg,.jpeg,.png" /></label>}
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="actions"><button disabled={!catalog}>Guardar documento</button><button type="button" className="button-secondary" onClick={cancel}>Cancelar</button></div>
  </fieldset></form>
}
