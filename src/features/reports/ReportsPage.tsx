import { useLayoutEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Download } from 'lucide-react'
import { useWorkspace } from '../../app/WorkspaceContext'
import type { Scope } from '../../domain/models'
import { reportFilename, reportPeriod, reportScope, reportShortcuts, reportStatus, type PdfMode } from '../../domain/operation-report'
import { formatTime } from '../../domain/time'
import { readOperationReport, reportWorkspaceAvailable } from '../../infrastructure/report-repository'
import { civilDate, reportCoverage, reportNumber } from './export-details'

const types = { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
function supportsFileShare(file: File) {
  try { return typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) === true }
  catch { return false }
}

export function ReportsPage({ scope }: { scope: Scope }) {
  const workspace = useWorkspace()
  const [period, setPeriod] = useState(() => reportPeriod('month'))
  const [includePending, setIncludePending] = useState(false)
  const [mode, setMode] = useState<PdfMode>('summary')
  const [file, setFile] = useState<File>()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const { organizationId, aqueductId, plantId } = scope
  const request = useRef<{ worker?: Worker } | null>(null)
  useLayoutEffect(() => () => {
    request.current?.worker?.terminate()
    request.current = null
  }, [workspace, organizationId, plantId])
  const query = [period.from, period.to, includePending].join('/')
  const result = useLiveQuery(async () => {
    try {
      const model = await readOperationReport(workspace, { organizationId, aqueductId, plantId }, period, includePending)
      return { query, model }
    } catch (failure) {
      return { query, error: failure instanceof Error ? failure.message : 'No fue posible consultar los registros locales.' }
    }
  }, [workspace, organizationId, aqueductId, plantId, period, includePending])
  const current = result?.query === query ? result : undefined
  const model = current?.model
  const coverage = model && reportCoverage(model)

  function deliver(share: boolean) {
    if (!file || !reportWorkspaceAvailable(workspace, organizationId)) return
    setError('')
    if (share) {
      if (supportsFileShare(file)) void navigator.share({ files: [file] }).catch((failure: DOMException) => {
        if (failure.name !== 'AbortError') setError('No se pudo compartir el archivo. Puedes descargarlo.')
      })
      return
    }
    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = file.name
    document.body.append(link)
    try { link.click() } finally {
      link.remove()
      // Safari can begin reading a delivered download after the click returns.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    }
  }

  async function exportReport(format: keyof typeof types) {
    if (!model?.records.length || request.current) return
    const task: { worker?: Worker } = {}
    request.current = task
    setFile(undefined)
    setError('')
    setWorking(true)
    const active = () => request.current === task && reportWorkspaceAvailable(workspace, organizationId)
    const finish = (message?: string) => {
      task.worker?.terminate()
      if (request.current !== task) return
      request.current = null
      setWorking(false)
      if (message) setError(message)
    }
    try {
      const snapshot = await readOperationReport(workspace, scope, period, includePending)
      if (!active()) { finish(); return }
      if (!snapshot.records.length) { finish('Ya no hay registros disponibles para exportar.'); return }
      const worker = new Worker(new URL('./export.worker.ts', import.meta.url), { type: 'module' })
      task.worker = worker
      const failed = () => finish('No se pudo generar el archivo. Verifica la preparación sin conexión o reduce el periodo.')
      worker.onerror = failed
      worker.onmessageerror = failed
      worker.onmessage = (event: MessageEvent<ArrayBuffer | null>) => {
        if (!active()) { finish(); return }
        if (!(event.data instanceof ArrayBuffer) || !event.data.byteLength) {
          finish('No se pudo generar el archivo. Intenta con un periodo más corto.')
          return
        }
        try {
          setFile(new File([event.data], reportFilename(snapshot, format, format === 'pdf' ? mode : undefined), { type: types[format] }))
          finish()
        } catch {
          finish('No se pudo preparar la descarga en este navegador.')
        }
      }
      worker.postMessage({ report: snapshot, format, mode })
    } catch (failure) {
      finish(failure instanceof Error ? failure.message : 'No fue posible preparar el informe.')
    }
  }

  return <>
    <h1>Informes</h1>
    <fieldset className="card report-filters" disabled={working}>
      <legend>Periodo de operación</legend>
      <div className="actions">
        {Object.entries(reportShortcuts).map(([key, label]) =>
          <button type="button" key={key} onClick={() => { setFile(undefined); setPeriod(reportPeriod(key as keyof typeof reportShortcuts)) }}>{label}</button>)}
      </div>
      <div className="fields">
        <label>Fecha inicial<input type="date" value={period.from} onChange={event => { setFile(undefined); setPeriod({ ...period, from: event.target.value }) }} /></label>
        <label>Fecha final<input type="date" value={period.to} onChange={event => { setFile(undefined); setPeriod({ ...period, to: event.target.value }) }} /></label>
      </div>
      {workspace.scope && <label className="report-pending"><input type="checkbox" checked={includePending}
        onChange={event => { setFile(undefined); setIncludePending(event.target.checked) }} /> Incluir registros pendientes sin conflicto</label>}
    </fieldset>
    {current?.error && <p className="error" role="alert">{current.error}</p>}
    {!current && <p role="status">Consultando registros locales…</p>}
    {model && <section className="card" aria-labelledby="report-preview">
      <h2 id="report-preview">Vista previa</h2>
      <p>{reportScope}</p>
      <p>Periodo solicitado · {civilDate(model.period.from)} al {civilDate(model.period.to)}</p>
      {coverage?.from && coverage.to && <p>Cobertura · {civilDate(coverage.from)} al {civilDate(coverage.to)} · Días con registros: {coverage.count}</p>}
      {model.demo ? <p>DEMO · Datos ficticios · Informe provisional</p>
        : model.provisional && <p>Informe provisional · Incluye registros pendientes de confirmación.</p>}
      <dl className="values">
        <div><dt>Registros incluidos</dt><dd>{model.records.length}</dd></div>
        <div><dt>Mediciones incluidas</dt><dd>{model.measurementCount}</dd></div>
        <div><dt>Sincronizados en el periodo</dt><dd>{model.counts.synced}</dd></div>
        <div><dt>Pendientes en el periodo</dt><dd>{model.counts.pending}</dd></div>
        <div><dt>Requieren revisión · Excluidos</dt><dd>{model.excludedReviews}</dd></div>
        {model.demo && <div><dt>Locales de demostración</dt><dd>{model.counts.demo}</dd></div>}
        {model.excludedPending > 0 && <div><dt>Pendientes excluidos</dt><dd>{model.excludedPending}</dd></div>}
      </dl>
      {model.records.length > 0 ? <>
        <h3>Primeros registros incluidos</h3>
        <ul>{model.records.slice(0, 5).map(record => <li key={record.id}>
          {formatTime(record.recordedAt)} · {record.responsibleName} · {reportStatus[record.status]}
          {' · ' + record.readings.length + (record.readings.length === 1 ? ' medición' : ' mediciones')}
        </li>)}</ul>
      </> : <p>No hay registros para exportar con este periodo y estos filtros.</p>}
      {model.statistics.length > 0 && <details>
        <summary>Estadísticas descriptivas</summary>
        <dl className="values">{model.statistics.slice(0, 6).map((group, index) => <div key={index}>
          <dt>{[group.parameterLabel, group.unit, 'v' + group.parameterVersion, group.productName, group.samplingPoint].filter(Boolean).join(' · ')}</dt>
          <dd>{group.count}{group.count === 1 ? ' lectura' : ' lecturas'} · Mín. {reportNumber(group.minimum)} · Máx. {reportNumber(group.maximum)}
            {' · Prom. ' + reportNumber(group.average)}</dd>
        </div>)}</dl>
        {model.statistics.length > 6 && <p>El informe incluye los {model.statistics.length} grupos.</p>}
      </details>}
    </section>}
    <section className="card" aria-label="Exportación">
      <p>Los archivos descargados quedan fuera del cifrado de la bóveda de XIE.</p>
      <label htmlFor="report-pdf-mode">Modalidad de PDF</label>
      <select id="report-pdf-mode" value={mode} disabled={working} onChange={event => {
        setFile(undefined)
        setMode(event.target.value === 'detailed' ? 'detailed' : 'summary')
      }}>
        <option value="summary">Informe resumido</option><option value="detailed">Informe detallado</option>
      </select>
      <div className="actions">
        <button type="button" disabled={working || !model?.records.length} onClick={() => void exportReport('pdf')}>
          <Download size={16} aria-hidden="true" /> Exportar PDF
        </button>
        <button type="button" disabled={working || !model?.records.length} onClick={() => void exportReport('xlsx')}>
          <Download size={16} aria-hidden="true" /> Exportar Excel
        </button>
      </div>
      {working && <p role="status">Generando informe…</p>}
      {file && <div>
        <p role="status">Archivo listo: {file.name}</p>
        <div className="actions">
          <button type="button" onClick={() => deliver(false)}>Descargar archivo</button>
          {supportsFileShare(file) && <button type="button" onClick={() => deliver(true)}>Compartir archivo</button>}
          <button type="button" onClick={() => setFile(undefined)}>Descartar archivo</button>
        </div>
      </div>}
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  </>
}
