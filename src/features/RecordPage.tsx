import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useParams } from 'react-router'
import type { Aggregate } from '../domain/models'
import { formatTime } from '../domain/time'
import { useWorkspace, useWorkspacePath } from '../app/WorkspaceContext'
import { getRecord } from '../infrastructure/repository'
import type { ConflictArchive } from '../infrastructure/sync-state'

export function RecordValues({ log, measurements }: Aggregate) {
  return <>
    <dl className="values">
      <div><dt>Fecha y hora de operación</dt><dd>{formatTime(log.recordedAt)}</dd></div>
      <div><dt>Responsable</dt><dd>{log.responsibleName}</dd></div>
      <div><dt>Mantenimiento</dt><dd>{log.maintenanceDescription || 'Sin descripción'}</dd></div>
      <div><dt>Observaciones</dt><dd>{log.notes || 'Sin observaciones'}</dd></div>
    </dl>
    <h3>Mediciones</h3>
    {measurements.length ? <dl className="values">{measurements.map(reading => <div key={reading.id}>
      <dt>{reading.parameterLabel}</dt><dd>{reading.value.toLocaleString('es-CO', { maximumSignificantDigits: 21, useGrouping: false })}
        {reading.unit && ' ' + reading.unit}{reading.productName && ' · ' + reading.productName}
        {reading.samplingPoint && ' · ' + reading.samplingPoint}</dd>
    </div>)}</dl> : <p>Sin mediciones registradas.</p>}
  </>
}

export function ConflictHistory({ archive }: { archive: ConflictArchive[] }) {
  if (!archive.length) return null
  return <section className="card"><h2>Historial de conflictos</h2>
    {[...archive].reverse().map(item => <details key={item.id}>
      <summary>{formatTime(item.resolvedAt)} · {item.strategy === 'server' ? 'Versión del servidor conservada'
        : item.strategy === 'reapply' ? 'Corrección reaplicada' : 'Nueva corrección'}</summary>
      <p>{item.reason}</p>
      <h3>Intención local archivada</h3><RecordValues {...item.conflict.local} />
      <p>{item.supersededIds.length} operaciones sustituidas.</p>
      {item.conflict.revisions.map(revision => <details key={revision.id}>
        <summary>Revisión archivada {revision.version} · {revision.reason}</summary>
        <RecordValues {...revision.snapshot} />
      </details>)}
      {item.draft && <details>
        <summary>Ver borrador anterior</summary>
        <p>{item.draft.input.date} · {item.draft.input.time} · {item.draft.input.responsibleName}</p>
        <p>{item.draft.reason}</p><p>{item.draft.input.maintenanceDescription}</p><p>{item.draft.input.notes}</p>
        <ul>{Object.entries(item.draft.input.readings).map(([id, reading]) =>
          <li key={id}>{item.conflict.local.measurements.find(value => value.parameterId === id)?.parameterLabel ?? id}
            {' · '}{reading.value} {reading.productName}</li>)}</ul>
      </details>}
    </details>)}
  </section>
}

export function RecordPage() {
  const { database: db } = useWorkspace()
  const path = useWorkspacePath()
  const { id = '' } = useParams()
  const record = useLiveQuery(async () => {
    const result = await getRecord(id, db)
    if (!result) return null
    const { log } = result
    const [organization, aqueduct, plant] = await Promise.all([
      db.organizations.get(log.organizationId), db.aqueducts.get(log.aqueductId), db.plants.get(log.plantId),
    ])
    const archive = db.protectedSchema ? await db.syncConflictArchive.where('entityId').equals(id).sortBy('resolvedAt') : []
    return { ...result, organization, aqueduct, plant, archive }
  }, [id, db])
  if (record === undefined) return <p role="status">Cargando registro…</p>
  if (!record) return <p role="alert">Registro no encontrado.</p>
  const suffix = '?planta=' + record.log.plantId
  return <>
    <Link to={path('/historial') + suffix}>Volver al historial</Link>
    <div className="section-header"><h1>Detalle del registro</h1>{!record.review &&
      <Link className="button" to={path('/registro/' + id + '/corregir') + suffix}>Corregir registro</Link>}</div>
    <section className="card">
      <p className="badge">Guardado en este dispositivo</p>
      {record.pending > 0 && <p>Pendiente de sincronización</p>}
      {record.synchronized && <p>Sincronizado</p>}
      {record.review && <p role="status">Requiere revisión. La versión local y los pendientes se conservaron.</p>}
      {record.review && <Link to={path('/registro/' + id + '/conflicto') + suffix}>Revisar conflicto</Link>}
      {record.review?.type === 'configuration_conflict' && <p>La configuración del parámetro cambió en el servidor.</p>}
      {record.review?.code === 'not_found' && <p>El registro base no está disponible en el servidor.</p>}
      {record.review?.type === 'validation_error' && <p>El servidor no pudo validar la operación. Conserva esta copia para revisión.</p>}
      {record.log.seeded && <p>Registro ficticio de demostración</p>}
      <dl className="values">
        <div><dt>Organización</dt><dd>{record.organization?.name}</dd></div>
        <div><dt>Acueducto</dt><dd>{record.aqueduct?.name}</dd></div>
        <div><dt>Planta</dt><dd>{record.plant?.name}</dd></div>
      </dl>
      <RecordValues {...record} />
    </section>
    <ConflictHistory archive={record.archive} />
    {record.review?.remote && <section className="card">
      <h2>Versión del servidor</h2>
      <p>Versión {record.review.remote.log.version}</p>
      <RecordValues log={{ ...record.review.remote.log, seeded: false }} measurements={record.review.remote.measurements.map(item => ({
        ...item, logId: id, productName: item.productName ?? undefined, samplingPoint: item.samplingPoint ?? undefined,
      }))} />
    </section>}
    <section className="card"><h2>Historial de revisiones</h2>
      {record.legacyHistoryIncomplete && <p>El servidor conserva un historial parcial de este registro.</p>}
      {record.revisions.map(revision => <details key={revision.id}>
        <summary>Versión {revision.version} · {revision.reason}{record.review && 'entityId' in revision ? ' · Servidor' : ''}</summary>
        <p>{formatTime(revision.changedAt)} · {revision.changedBy}</p>
        <RecordValues {...revision.snapshot} />
      </details>)}
    </section>
  </>
}
