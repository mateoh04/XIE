import { SyncProtocolError } from '../domain/change-protocol'
import { preparePendingOperation } from './repository'
import { cursorKey, lastSyncKey, pendingByVersion, preserveReview, reconcilePage, storeAcknowledgement } from './sync-reconciliation'
import { openSyncTransport, SyncFault } from './sync-transport'
import { blockVault, scopeKey, type ActiveVault } from './vault'

const maxAttempts = 8
const pageLimit = 6
const pausedUntil = Number.MAX_SAFE_INTEGER
export const retryDelay = (attempt: number, jitter = Math.random()) =>
  Math.min(90000, 2000 * 2 ** Math.min(6, Math.max(0, attempt - 1))) * (0.75 + jitter * 0.25)

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'session' | 'error'
export interface CoordinatorState { status: SyncStatus; message?: string }

export class SyncCoordinator {
  private abort = new AbortController()
  private running = false
  private requested = false
  private manual = false
  private timer?: ReturnType<typeof setTimeout>
  private failures = 0
  private catalogChecked = 0

  constructor(private readonly vault: ActiveVault, private readonly notify: (state: CoordinatorState) => void,
    private readonly revoke: () => void, private readonly connect = openSyncTransport) {}

  stop() {
    this.abort.abort()
    clearTimeout(this.timer)
  }

  trigger(manual = false) {
    if (this.abort.signal.aborted || !this.vault.isUsable()) return
    this.manual ||= manual
    this.requested = true
    if (!this.running) void this.drain()
  }

  private guard() {
    this.abort.signal.throwIfAborted()
    if (!this.vault.isUsable()) throw new Error('El espacio local ya no está disponible.')
  }

  private schedule(delay: number) {
    clearTimeout(this.timer)
    if (!this.abort.signal.aborted) this.timer = setTimeout(() => this.trigger(), delay)
  }

  private async drain() {
    this.running = true
    try {
      if (!navigator.locks) {
        this.requested = false
        this.notify({ status: 'error', message: 'Este navegador no permite coordinar la sincronización entre pestañas.' })
        return
      }
      await navigator.locks.request('xie:sync:' + scopeKey(this.vault.scope), { ifAvailable: true }, async lock => {
        if (!lock) {
          this.schedule(1500)
          return
        }
        await this.drainLocked()
      })
    } catch (error) {
      if (!this.abort.signal.aborted) this.notify({
        status: 'error', message: error instanceof Error ? error.message : 'No se pudo coordinar la sincronización.',
      })
    } finally {
      this.running = false
    }
  }

  private async drainLocked() {
    while (this.requested && !this.abort.signal.aborted) {
      this.requested = false
      const manual = this.manual
      this.manual = false
      if (!navigator.onLine) {
        this.notify({ status: 'offline', message: 'Sin conexión. Los cambios permanecen en este dispositivo.' })
        break
      }
      this.notify({ status: 'syncing' })
      try {
        const delay = await this.cycle(manual)
        this.failures = 0
        this.guard()
        this.notify({ status: 'idle' })
        if (delay !== undefined) this.schedule(delay)
      } catch (error) {
        if (this.abort.signal.aborted) break
        if (error instanceof SyncFault && error.kind === 'revoked') {
          // Lock even if local storage fails. The revoked server session cannot authorize another request.
          try { await blockVault(this.vault.scope) } catch { /* Lock despite a local storage failure. */ }
          this.stop()
          this.revoke()
          break
        }
        if (error instanceof SyncFault && error.kind === 'session') {
          this.notify({ status: 'session', message: error.message })
          break
        }
        this.notify({ status: 'error', message: error instanceof Error ? error.message : 'No se pudo completar la sincronización.' })
        if (error instanceof SyncFault && error.kind === 'transient' && ++this.failures < maxAttempts) this.schedule(retryDelay(this.failures))
        break
      }
    }
  }

  private commit<T>(write: () => Promise<T>) {
    return this.vault.commit(write, 'sync')
  }

  private async cycle(manual: boolean): Promise<number | undefined> {
    this.guard()
    await this.vault.assertCurrent()
    this.guard()
    const db = this.vault.database
    const transport = await this.connect(this.vault.scope, this.abort.signal)
    if (manual || Date.now() - this.catalogChecked > 300000) {
      const catalog = await transport.catalog().catch(() => {
        throw new SyncFault('transient', 'No se pudo actualizar el catálogo autorizado.')
      })
      this.guard()
      await this.vault.refreshCatalog(catalog)
      this.catalogChecked = Date.now()
    }
    const operations = (await db.outbox.toArray())
      .sort((a, b) => a.entityId.localeCompare(b.entityId) || a.targetVersion - b.targetVersion)
    let earliest = pausedUntil
    let attempted = 0
    let deferred = false
    for (const operation of operations) {
      this.guard()
      if (operation.organizationId !== this.vault.scope.organizationId) throw new SyncProtocolError()
      const [head, conflict, retry, recordState] = await Promise.all([
        pendingByVersion(db, operation.entityId).then(rows => rows[0]),
        db.syncConflicts.get(operation.entityId), db.syncRetries.get(operation.operationId),
        db.syncRecords.get(operation.entityId),
      ])
      if (head?.operationId !== operation.operationId || conflict) continue
      if (operation.baseVersion > (recordState?.confirmedVersion ?? 0)) {
        await this.commit(async () => preserveReview(
          db, await pendingByVersion(db, operation.entityId), 'validation_error', undefined, 'missing_base_acknowledgement'))
        continue
      }
      if (!manual && retry && retry.dueAt > Date.now()) {
        earliest = Math.min(earliest, retry.dueAt)
        continue
      }
      if (attempted >= 16) { deferred = true; break }
      attempted += 1
      const request = await preparePendingOperation(this.vault, operation.operationId).catch(() => undefined)
      this.guard()
      if (!request) {
        await this.commit(async () => preserveReview(db, await pendingByVersion(db, operation.entityId), 'validation_error'))
        continue
      }
      let response
      try {
        response = await transport.push(request)
      } catch (error) {
        this.guard()
        if (error instanceof SyncFault && error.kind === 'transient') {
          const attempts = operation.attempts + 1
          const dueAt = attempts >= maxAttempts ? pausedUntil : Date.now() + retryDelay(attempts)
          await this.commit(async () => {
            await db.outbox.update(operation.operationId, { attempts, lastError: error.message })
            await db.syncRetries.put({ operationId: operation.operationId, entityId: operation.entityId, dueAt, message: error.message })
          })
          earliest = Math.min(earliest, dueAt)
          continue
        }
        if (!(error instanceof SyncProtocolError)) throw error
        await this.commit(async () => preserveReview(db, await pendingByVersion(db, operation.entityId), 'protocol_error'))
        continue
      }
      this.guard()
      if (response.status === 'applied' || response.status === 'already_applied') {
        await this.commit(() => storeAcknowledgement(db, operation, response))
      } else {
        if (response.status === 'forbidden') await transport.membership()
        this.guard()
        const type = response.status === 'forbidden' ? 'authorization_error'
          : response.status === 'retired' ? 'configuration_conflict' : response.status
        const remote = 'serverSnapshot' in response ? response.serverSnapshot ?? undefined : undefined
        const code = 'code' in response ? response.code : response.status === 'retired' ? 'operation_retired' : 'operation_not_authorized'
        await this.commit(async () => preserveReview(db, await pendingByVersion(db, operation.entityId), type, remote, code))
      }
    }

    for (let index = 0; index < 3; index++) {
      this.guard()
      const cursor = (await db.metadata.get(cursorKey))?.value ?? '0'
      const page = await transport.pull(cursor, pageLimit)
      this.guard()
      if (page.status === 'forbidden') throw new SyncFault('revoked', 'Se requiere verificar el acceso en línea.')
      if (page.status !== 'ok') throw new SyncProtocolError()
      if (page.changes.length) await this.commit(() => reconcilePage(db, cursor, page))
      if (!page.hasMore) {
        const confirmed = new Set((await db.syncRecords.toArray()).filter(state => state.confirmedVersion > 0).map(state => state.entityId))
        const unknown = await db.operationLogs.filter(log =>
          confirmed.has(log.id) && log.originalRequiredParameterIds === undefined).primaryKeys()
        for (let offset = 0; offset < unknown.length; offset += 32) {
          const requirements = await transport.originalRequirements(unknown.slice(offset, offset + 32))
          this.guard()
          if (!requirements) break
          await this.commit(() => db.operationLogs.bulkUpdate(requirements.map(row => ({
            key: row.id, changes: { originalRequiredParameterIds: row.original_required_parameter_ids },
          }))))
        }
        const last = (await db.metadata.get(lastSyncKey))?.value
        if (!last || Date.now() - Date.parse(last) > 60000) await this.commit(() =>
          db.metadata.put({ key: lastSyncKey, value: new Date().toISOString() }))
        return deferred ? 1000 : earliest < pausedUntil ? Math.max(250, earliest - Date.now()) : undefined
      }
    }
    return 1000
  }
}
