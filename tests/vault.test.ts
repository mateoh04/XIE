// @vitest-environment node
import Dexie from 'dexie'
import { IDBObjectStore } from 'fake-indexeddb'
import { expect, test, vi } from 'vitest'
import { blockVault, localVaults, provision, scopeKey, unlock, type Catalog, type VaultScope } from '../src/infrastructure/vault'
import { preparePendingOperation, saveLog } from '../src/infrastructure/repository'
import type { LogInput } from '../src/domain/validation'

const passphrase = 'Frase de pruebas, larga y ficticia'
function fixture(userId: string = crypto.randomUUID()) {
  const organizationId = crypto.randomUUID()
  const aqueductId = crypto.randomUUID()
  const plantId = crypto.randomUUID()
  const parameterId = crypto.randomUUID()
  const scope: VaultScope = { userId, organizationId }
  const catalog: Catalog = {
    organization: { id: organizationId, name: 'Organización ficticia', isDemo: false },
    aqueducts: [{ id: aqueductId, name: 'Acueducto ficticio', organizationId, location: '' }],
    plants: [{ id: plantId, name: 'PTAP ficticia', aqueductId }],
    parameters: [{ id: parameterId, plantId, code: 'flow', label: 'Caudal', unit: 'L/s',
      required: true, active: true, displayOrder: 0, version: 1 }],
    verifiedAt: Date.now(),
  }
  const input: LogInput = {
    organizationId, aqueductId, plantId, date: '2026-06-03', time: '09:30',
    responsibleName: 'Operador declarado ficticio', notes: 'Observación cifrada ficticia',
    maintenanceDescription: '', readings: { [parameterId]: { value: '0' } },
  }
  return { scope, catalog, input, parameterId }
}

test('cifra el agregado, conserva un borrador y construye la operación inmutable por versión', async () => {
  const { scope, catalog, input, parameterId } = fixture()
  const vault = await provision(scope, catalog, passphrase, 7, 10)
  const inspect = new Dexie('xie-protected')
  await inspect.open()
  const persisted = inspect.table('vaults')
  const key = scopeKey(scope)
  const before = await persisted.get(key)
  const record = await vault.commit(() => saveLog(vault.database, input, { actorId: scope.userId }))
  const first = (await vault.database.outbox.toArray())[0]
  const original = await preparePendingOperation(vault, first.operationId)
  expect(original.measurements[0]).toMatchObject({ value: 0, unit: 'L/s', parameterVersion: 1 })
  expect(original.record.responsibleName).toBe(input.responsibleName)
  expect((await vault.database.logRevisions.toArray())[0].changedBy).toBe(scope.userId)

  await vault.commit(() => saveLog(vault.database, { ...input, readings: { [parameterId]: { value: '1,25' } } }, {
    actorId: scope.userId, correction: { id: record.id, expectedVersion: 1, reason: 'Corrección ficticia' },
  }))
  await vault.commit(() => vault.database.drafts.put({ id: 'draft', input, reason: '', parameterSignature: '' }))
  const after = await persisted.get(key)
  expect(after.revision).toBe(before.revision + 3)
  expect(after.nonce).not.toEqual(before.nonce)
  expect(JSON.stringify(after)).not.toContain(input.notes)
  expect(new TextDecoder().decode(after.ciphertext)).not.toContain(input.notes)
  vault.close()
  await expect(unlock(scope, 'frase incorrecta larga')).rejects.toThrow(/incorrecta/)
  const reopened = await unlock(scope, passphrase)
  expect(await reopened.database.drafts.get('draft')).toMatchObject({ input })
  expect(await reopened.database.operationLogs.get(record.id)).toMatchObject({ version: 2 })
  expect(await preparePendingOperation(reopened, first.operationId)).toEqual(original)
  await expect(preparePendingOperation({ database: reopened.database, commit: async write => write() }, first.operationId))
    .rejects.toThrow(/inmutable/)
  await expect(preparePendingOperation({ ...reopened, scope: { ...scope, userId: crypto.randomUUID() }, commit: async write => write() }, first.operationId))
    .rejects.toThrow(/inmutable/)
  reopened.close()
  inspect.close()
}, 30_000)

test('aislamiento, formato incompatible, manipulación y revocación preservan la bóveda', async () => {
  const a = fixture()
  const b = fixture(a.scope.userId)
  const c = fixture()
  const active = await provision(a.scope, a.catalog, passphrase, 1, 10)
  active.close()
  const other = await provision(b.scope, b.catalog, passphrase, 7, 10)
  expect(await other.database.organizations.get(a.scope.organizationId)).toBeUndefined()
  expect(await other.database.organizations.get(b.scope.organizationId)).toBeDefined()
  other.close()
  expect(await localVaults(a.scope.userId)).toHaveLength(2)
  await expect(unlock(c.scope, passphrase)).rejects.toThrow(/No existe/)

  const inspect = new Dexie('xie-protected')
  await inspect.open()
  const table = inspect.table('vaults')
  const row = await table.get(scopeKey(a.scope))
  await table.put({ ...row, ...c.scope, id: scopeKey(c.scope) })
  await expect(unlock(c.scope, passphrase)).rejects.toThrow(/cifrado/)
  await table.put({ ...row, format: 2 })
  await expect(unlock(a.scope, passphrase)).rejects.toThrow(/formato incompatible/)
  const tampered = new Uint8Array(row.ciphertext.slice(0))
  tampered[0] ^= 1
  await table.put({ ...row, ciphertext: tampered.buffer })
  await expect(unlock(a.scope, passphrase)).rejects.toThrow(/cifrado/)
  await table.put(row)
  const now = vi.spyOn(Date, 'now').mockReturnValue(a.catalog.verifiedAt + 86400001)
  try { await expect(unlock(a.scope, passphrase)).rejects.toThrow(/verificar el acceso/) }
  finally { now.mockRestore() }
  await blockVault(a.scope)
  await expect(unlock(a.scope, passphrase)).rejects.toThrow(/verificar el acceso/)
  expect((await table.get(row.id)).ciphertext).toEqual(row.ciphertext)
  inspect.close()
}, 30_000)

test('una escritura fallida o desactualizada no reemplaza el último agregado cifrado', async () => {
  const { scope, catalog, input } = fixture()
  const first = await provision(scope, catalog, passphrase, 7, 10)
  const stale = await unlock(scope, passphrase)
  const put = IDBObjectStore.prototype.put
  const deny = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
    if (this.name === 'vaults') throw new DOMException('Cuota ficticia', 'QuotaExceededError')
    return put.call(this, value, key)
  })
  try {
    await expect(first.commit(() => saveLog(first.database, input, { actorId: scope.userId }))).rejects.toThrow(/espacio suficiente/)
    expect(await first.database.operationLogs.count()).toBe(0)
    expect(await first.database.logRevisions.count()).toBe(0)
    expect(await first.database.outbox.count()).toBe(0)
  } finally { deny.mockRestore() }
  await first.commit(() => saveLog(first.database, input, { actorId: scope.userId }))
  await expect(stale.commit(() => saveLog(stale.database, input, { actorId: scope.userId }))).rejects.toThrow(/Otra pestaña/)
  expect(await stale.database.operationLogs.count()).toBe(0)
  first.close()
  stale.close()
  const reopened = await unlock(scope, passphrase)
  expect(await reopened.database.operationLogs.count()).toBe(1)
  expect(await reopened.database.measurements.count()).toBe(1)
  expect(await reopened.database.logRevisions.count()).toBe(1)
  expect(await reopened.database.outbox.count()).toBe(1)
  reopened.close()
}, 30_000)
