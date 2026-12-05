import Dexie, { type Table } from 'dexie'
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb'
import { z } from 'zod'
import type { Aqueduct, Organization, Parameter, Plant } from '../domain/models'
import { XieDatabase } from './database'
import { classifyStorageError, StorageFault, storageEvent, type CommitKind } from './storage-diagnostics'

export interface VaultScope { userId: string; organizationId: string }
export interface Catalog { organization: Organization; aqueducts: Aqueduct[]; plants: Plant[]; parameters: Parameter[]; verifiedAt: number }
export interface Workspace {
  database: XieDatabase
  scope?: VaultScope
  commit<T>(write: () => Promise<T>, kind?: CommitKind): Promise<T>
}
export interface VaultPolicy { verifiedAt: number; expiresAt: number; inactivityMinutes: number }
type Rows = Record<string, unknown[]>
interface Payload { schema: 1 | 2 | 3; policy: VaultPolicy; rows: Rows }

interface Envelope extends VaultScope {
  id: string
  format: 1 | 2 | 3
  revision: number
  salt: Uint8Array<ArrayBuffer>
  nonce: Uint8Array<ArrayBuffer>
  ciphertext: ArrayBuffer
  blocked?: boolean
  blockedAt?: number
}

const iterations = 600_000
export const defaultOfflineDays = 7
export const defaultInactivityMinutes = 10
export const maxBytes = 12 * 1024 * 1024
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const validScope = z.object({ userId: z.uuid(), organizationId: z.uuid() })
const offlineError = 'Se requiere verificar el acceso en línea.'
const allowedTime = z.object({
  verifiedAt: z.number().int().nonnegative(),
  expiresAt: z.number().int().positive(),
  inactivityMinutes: z.number().int().min(1).max(30),
})

export const scopeKey = (scope: VaultScope) => scope.userId + '/' + scope.organizationId

class VaultDatabase extends Dexie {
  vaults!: Table<Envelope, string>
  constructor() {
    super('xie-protected')
    this.version(1).stores({ vaults: 'id' })
  }
}
const vaultDatabase = new VaultDatabase()

function validateEnvelope(row: Envelope, scope: VaultScope) {
  if (row.id !== scopeKey(scope) || row.userId !== scope.userId || row.organizationId !== scope.organizationId ||
      (![1, 2, 3].includes(row.format)) || !Number.isSafeInteger(row.revision) || row.revision < 1 ||
      row.salt?.byteLength !== 16 || row.nonce?.byteLength !== 12 ||
      !(row.ciphertext instanceof ArrayBuffer) || row.ciphertext.byteLength > maxBytes + 16) {
    throw new Error('La bóveda tiene un formato incompatible o está dañada. Se conservó el archivo cifrado.')
  }
}

function aad(row: Pick<Envelope, 'format' | 'id' | 'revision'>) {
  return encoder.encode(JSON.stringify(['XIE', 'AES-GCM', 'PBKDF2-SHA-256', iterations, row.format, row.format, row.id, row.revision]))
}
async function derive(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  if (!crypto.subtle) throw new Error('El acceso protegido requiere HTTPS o localhost y Web Crypto.')
  if (passphrase.length > 256) throw new Error('La frase de acceso admite hasta 256 caracteres.')
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

async function encrypt(row: Omit<Envelope, 'nonce' | 'ciphertext'>, payload: Payload, key: CryptoKey): Promise<Envelope> {
  const bytes = encoder.encode(JSON.stringify(payload))
  if (bytes.byteLength > maxBytes) throw new StorageFault('VAULT_CAPACITY', 'La bóveda alcanzó su límite local. Se conservó el último estado guardado.')
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  try {
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad(row) }, key, bytes)
    return { ...row, nonce, ciphertext }
  } finally { bytes.fill(0) }
}

async function decrypt(row: Envelope, key: CryptoKey, database: XieDatabase): Promise<Payload> {
  let bytes: ArrayBuffer
  try {
    bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: row.nonce, additionalData: aad(row) }, key, row.ciphertext)
  } catch {
    throw new Error('La frase de acceso es incorrecta o el contenido cifrado está dañado.')
  }
  try {
    const value = z.object({ schema: z.union([z.literal(1), z.literal(2), z.literal(3)]), policy: allowedTime, rows: z.record(z.string(), z.array(z.unknown())) })
      .parse(JSON.parse(decoder.decode(bytes)))
    const tables = database.tables.filter(table => value.schema === 3 || (value.schema === 2 ? table.name !== 'syncConflictArchive' : !table.name.startsWith('sync')))
    if (value.schema !== row.format || Object.keys(value.rows).length !== tables.length ||
        tables.some(table => !Array.isArray(value.rows[table.name]))) throw new Error('Tablas incompatibles')
    // Authenticate the original format before initializing its missing tables.
    for (const table of database.tables) if (!tables.includes(table)) value.rows[table.name] = []
    return value
  } catch {
    throw new Error('La versión de los datos protegidos es incompatible o está dañada. Se conservó la bóveda.')
  } finally { new Uint8Array(bytes).fill(0) }
}

function memoryDatabase() {
  return new XieDatabase('xie-memory-' + crypto.randomUUID(), { indexedDB: new IDBFactory(), IDBKeyRange }, true)
}

async function snapshot(database: XieDatabase, policy: VaultPolicy): Promise<Payload> {
  const tableRows = await Promise.all(database.tables.map(async table => [table.name, await table.toArray()] as const))
  return { schema: 3, policy, rows: Object.fromEntries(tableRows) }
}

async function writeCatalog(database: XieDatabase, catalog: Catalog, scope: VaultScope) {
  if (catalog.organization.id !== scope.organizationId || catalog.organization.isDemo ||
      catalog.aqueducts.some(item => item.organizationId !== scope.organizationId) ||
      catalog.plants.some(item => !catalog.aqueducts.some(aqueduct => aqueduct.id === item.aqueductId)) ||
      catalog.parameters.some(item => !catalog.plants.some(plant => plant.id === item.plantId))) {
    throw new Error('El catálogo recibido no corresponde a este espacio.')
  }
  await database.organizations.put(catalog.organization)
  // Retain names of existing plants for local historical records. Parameters follow the authorized download.
  await database.aqueducts.bulkPut(catalog.aqueducts)
  const available = new Set(catalog.plants.map(plant => plant.id))
  await database.plants.toCollection().modify(plant => { plant.available = available.has(plant.id) })
  await database.plants.bulkPut(catalog.plants)
  await database.plantParameters.clear()
  await database.plantParameters.bulkAdd(catalog.parameters)
}

function newPolicy(days: number, inactivityMinutes: number, verifiedAt: number): VaultPolicy {
  return allowedTime.parse({
    verifiedAt, expiresAt: verifiedAt + z.number().int().min(1).max(7).parse(days) * 86400000, inactivityMinutes,
  })
}

export class ActiveVault implements Workspace {
  private key?: CryptoKey
  private readonly salt: Envelope['salt']
  private revision: number
  private bytes: number
  get persistedBytes() { return this.bytes }
  private readonly id: string
  private nextTicket = 0
  private pendingCommits = 0

  constructor(readonly database: XieDatabase, readonly scope: VaultScope, envelope: Envelope,
    key: CryptoKey, public policy: VaultPolicy) {
    this.key = key
    this.salt = envelope.salt
    this.revision = envelope.revision
    this.bytes = envelope.ciphertext.byteLength - 16
    this.id = envelope.id
  }

  close() {
    storageEvent({ kind: 'lifecycle', stage: 'closed', queued: this.pendingCommits })
    this.key = undefined
    this.database.close({ disableAutoOpen: true })
  }

  isUsable() {
    return Boolean(this.key) && Date.now() < this.policy.expiresAt && Date.now() + 60000 >= this.policy.verifiedAt
  }

  async assertCurrent() {
    const valid = await this.database.transaction('r', this.database.tables, async () => {
      const current = await Dexie.waitFor(Dexie.ignoreTransaction(() => vaultDatabase.vaults.get(this.id)))
      return this.isUsable() && !!current && !current.blocked && current.revision === this.revision
    })
    if (!valid) {
      this.close()
      throw new StorageFault('VAULT_STALE', 'La copia del espacio ya no está vigente. Vuelve a abrirla para sincronizar.')
    }
  }

  commit<T>(write: () => Promise<T>, kind: CommitKind = 'other'): Promise<T> {
    return this.persist(write, kind)
  }

  private async persist<T>(write: () => Promise<T>, kind: CommitKind, renewal?: VaultPolicy): Promise<T> {
    const ticket = ++this.nextTicket
    this.pendingCommits++
    const event = (stage: Parameters<typeof storageEvent>[0]['stage'], error?: unknown) =>
      storageEvent({ kind, stage, ticket, queued: this.pendingCommits, persisted }, error)
    let persisted = false
    event('queued')
    try {
      return await this.database.transaction('rw', this.database.tables, async () => {
        event('start')
        const key = this.key
        if (!key || (!renewal && !this.isUsable())) throw new StorageFault('VAULT_LOCKED', offlineError)
        const policy = renewal ?? this.policy
        const result = await write()
        event('memory')
        const payload = await snapshot(this.database, policy)
        event('snapshot')
        const expected = this.revision
        await Dexie.waitFor(Dexie.ignoreTransaction(async () => {
          const row = await encrypt({
            userId: this.scope.userId, organizationId: this.scope.organizationId,
            id: this.id, format: 3, revision: expected + 1, salt: this.salt,
          }, payload, key)
          event('ciphertext')
          await vaultDatabase.transaction('rw', vaultDatabase.vaults, async () => {
            const current = await vaultDatabase.vaults.get(this.id)
            event('cas')
            if (!this.key || (!renewal && !this.isUsable())) throw new StorageFault('VAULT_LOCKED', offlineError)
            if (!current || current.revision !== expected) {
              throw new StorageFault('VAULT_STALE', 'Otra pestaña cambió la bóveda. Bloquea y vuelve a abrir este espacio.')
            }
            if (current.blocked && (!renewal || policy.verifiedAt <= (current.blockedAt ?? 0))) {
              throw new StorageFault('VAULT_LOCKED', offlineError)
            }
            await vaultDatabase.vaults.put(row)
          })
          this.bytes = row.ciphertext.byteLength - 16
          persisted = true
          event('durable')
        }))
        this.revision = expected + 1
        this.policy = policy
        return result
      }).then(result => { event('complete'); return result })
    } catch (error) {
      event('failed', error)
      if (persisted) {
        this.close()
        throw new StorageFault('VAULT_UNCONFIRMED', 'Se guardó la bóveda, pero no se pudo confirmar su vista en memoria. Vuelve a abrirla.', error)
      }
      if (classifyStorageError(error).code === 'DEXIE_QUOTA') {
        throw new StorageFault('DEXIE_QUOTA', 'No hay espacio suficiente. Se conservó el último estado cifrado.', error)
      }
      throw error
    } finally {
      this.pendingCommits--
    }
  }

  renew(catalog: Catalog, days: number, minutes: number) {
    return this.persist(() => writeCatalog(this.database, catalog, this.scope), 'catalog', newPolicy(days, minutes, catalog.verifiedAt))
  }

  async refreshCatalog(catalog: Catalog) {
    const bytes = encoder.encode(JSON.stringify([catalog.organization, catalog.aqueducts, catalog.plants, catalog.parameters]))
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    bytes.fill(0)
    const candidate = Array.from(hash, value => value.toString(16).padStart(2, '0')).join('')
    const previous = (await this.database.metadata.get('sync:catalog'))?.value
    if (candidate === previous) return
    await this.commit(async () => {
      await writeCatalog(this.database, catalog, this.scope)
      await this.database.metadata.put({ key: 'sync:catalog', value: candidate })
    }, 'catalog')
  }
}

export async function provision(scope: VaultScope, catalog: Catalog, passphrase: string, days: number, minutes: number) {
  validScope.parse(scope)
  if (passphrase.trim().length < 14) throw new Error('Usa una frase local de al menos 14 caracteres.')
  const policy = newPolicy(days, minutes, catalog.verifiedAt)
  const database = memoryDatabase()
  try {
    await database.transaction('rw', database.tables, () => writeCatalog(database, catalog, scope))
    const salt = crypto.getRandomValues(new Uint8Array(16))
    const key = await derive(passphrase, salt)
    const row = await encrypt({ ...scope, id: scopeKey(scope), format: 3, revision: 1, salt }, await snapshot(database, policy), key)
    try {
      await vaultDatabase.vaults.add(row)
    } catch (error) {
      if (error instanceof Error && error.name === 'ConstraintError') throw new Error('Este espacio ya existe. Desbloquéalo con su frase original.')
      throw error
    }
    return new ActiveVault(database, scope, row, key, policy)
  } catch (error) {
    database.close({ disableAutoOpen: true })
    throw error
  }
}

export async function unlock(scope: VaultScope, passphrase: string, renewal?: { catalog: Catalog; days: number; minutes: number }) {
  validScope.parse(scope)
  const row = await vaultDatabase.vaults.get(scopeKey(scope))
  if (!row) throw new Error('No existe un espacio protegido con esa identificación.')
  validateEnvelope(row, scope)
  if (row.blocked && !renewal) throw new Error(offlineError)
  const database = memoryDatabase()
  try {
    const key = await derive(passphrase, row.salt)
    const payload = await decrypt(row, key, database)
    if (!renewal && (Date.now() >= payload.policy.expiresAt || Date.now() + 60000 < payload.policy.verifiedAt)) {
      throw new Error(offlineError)
    }
    await database.transaction('rw', database.tables, () =>
      Promise.all(database.tables.map(table => table.bulkAdd(payload.rows[table.name]))),
    )
    const latest = await vaultDatabase.vaults.get(row.id)
    if (!latest || latest.revision !== row.revision || (latest.blocked && !renewal)) throw new Error(offlineError)
    const active = new ActiveVault(database, scope, row, key, payload.policy)
    if (renewal) await active.renew(renewal.catalog, renewal.days, renewal.minutes)
    return active
  } catch (error) {
    database.close({ disableAutoOpen: true })
    throw error
  }
}

export async function localVaults(userId?: string) {
  const rows = await vaultDatabase.vaults.toArray()
  return rows.filter(row => !userId || row.userId === userId).map(({ id, userId: user, organizationId, blocked }) =>
    ({ id, userId: user, organizationId, blocked }))
}

export async function blockVault(scope: VaultScope) {
  await vaultDatabase.vaults.update(scopeKey(scope), { blocked: true, blockedAt: Date.now() })
}
