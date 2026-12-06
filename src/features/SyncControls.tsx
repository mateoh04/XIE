import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useStatus } from '../app/Status'
import { SyncCoordinator, type CoordinatorState } from '../infrastructure/sync-coordinator'
import { lastSyncKey } from '../infrastructure/sync-reconciliation'
import { maxBytes, type ActiveVault } from '../infrastructure/vault'
import { formatTime } from '../domain/time'

export function SyncControls({ vault, userId, onRevoked, onSignIn }: {
  vault: ActiveVault; userId?: string; onRevoked: () => void; onSignIn: () => void
}) {
  const { online } = useStatus()
  const [status, setStatus] = useState<CoordinatorState>({ status: 'idle' })
  const [bytes, setBytes] = useState(vault.persistedBytes)
  const coordinator = useRef<SyncCoordinator | undefined>(undefined)
  const db = vault.database
  const summary = useLiveQuery(async () => {
    const [keys, blocked, last, retries] = await Promise.all([
      db.outbox.toCollection().primaryKeys(), db.syncConflicts.count(), db.metadata.get(lastSyncKey), db.syncRetries.count(),
    ])
    return { pending: keys.length, signature: keys.join('/'), blocked, last: last?.value, retries }
  }, [db])
  const signature = summary?.signature
  useEffect(() => {
    const update = () => setBytes(vault.persistedBytes)
    window.addEventListener('xie:storage-diagnostic', update)
    return () => window.removeEventListener('xie:storage-diagnostic', update)
  }, [vault])
  useEffect(() => {
    if (!online || userId !== vault.scope.userId) return
    const instance = new SyncCoordinator(vault, setStatus, onRevoked)
    coordinator.current = instance
    let lastFocus = Date.now()
    const focus = () => {
      if (Date.now() - lastFocus >= 15000) {
        lastFocus = Date.now()
        instance.trigger()
      }
    }
    window.addEventListener('focus', focus)
    instance.trigger()
    return () => {
      coordinator.current = undefined
      instance.stop()
      window.removeEventListener('focus', focus)
    }
  }, [vault, userId, online, onRevoked])

  useEffect(() => {
    if (signature) coordinator.current?.trigger()
  }, [signature])

  const authorized = userId === vault.scope.userId
  const usage = bytes / maxBytes
  return <section aria-label="Sincronización" className="sync-status">
    <p role="status">
      {!authorized ? 'Inicia sesión para sincronizar.' : !online ? 'Sin conexión. Los cambios permanecen en este dispositivo.'
        : status.status === 'syncing' ? 'Sincronizando…' : status.message ?? 'Sincronización disponible en primer plano.'}
    </p>
    {summary && <p><strong>{summary.pending} pendientes · {summary.blocked} requieren revisión</strong>
      {summary.retries > 0 && ' · Hay operaciones que esperan reintento'}</p>}
    {usage >= 0.8 && <p role="status">La bóveda se acerca a su límite. Los datos guardados se conservan.</p>}
    {!authorized || status.status === 'session' ? <button onClick={onSignIn} disabled={!online}>Iniciar sesión para sincronizar</button> :
      <button disabled={!online || status.status === 'syncing'} onClick={() => coordinator.current?.trigger(true)}>Sincronizar ahora</button>}
    <details>
      <summary>Capacidad de la bóveda · {Math.round(usage * 100)} %</summary>
      <p>Límite local de 12 MiB. La cuota de almacenamiento del navegador es independiente.</p>
      {summary?.last && <p>Última consulta confirmada: {formatTime(summary.last)}</p>}
    </details>
  </section>
}
