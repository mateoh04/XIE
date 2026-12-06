import { documentBudget, type DocumentCreation, type DocumentEntry } from '../domain/documents'
import type { XieDatabase } from './database'
import type { ActiveVault } from './vault'

const prefix = 'documents:'
export const documentCatalogKey = prefix + 'catalog'
export const documentCatalogUpdatedKey = prefix + 'updated-at'
export const pendingDocumentKey = prefix + 'pending'
export const documentCopyKey = (id: string) => prefix + 'copy:' + id

export async function readDocuments(db: XieDatabase) {
  const row = await db.metadata.get(documentCatalogKey)
  return row ? JSON.parse(row.value) as DocumentEntry[] : undefined
}

export async function readPendingDocument(db: XieDatabase) {
  const row = await db.metadata.get(pendingDocumentKey)
  return row ? JSON.parse(row.value) as DocumentCreation : undefined
}

async function checkBudget(db: XieDatabase) {
  const rows = await db.metadata.where('key').startsWith(prefix).toArray()
  if (new TextEncoder().encode(JSON.stringify(rows)).byteLength > documentBudget) {
    throw new Error('Se alcanzó el límite local de documentos. Libera una copia local para continuar.')
  }
}

export function rememberDocumentCreation(vault: ActiveVault, request: DocumentCreation) {
  return vault.commit(async () => {
    await vault.database.metadata.add({ key: pendingDocumentKey, value: JSON.stringify(request) })
    await checkBudget(vault.database)
  })
}

export function storeDocumentCatalog(vault: ActiveVault, entries: DocumentEntry[], submitted?: string) {
  return vault.commit(async () => {
    if (submitted) {
      const pending = await readPendingDocument(vault.database)
      if (pending?.id !== submitted) throw new Error('Cambió la solicitud pendiente del espacio.')
      await vault.database.metadata.delete(pendingDocumentKey)
    }
    const newest = new Map((await readDocuments(vault.database) ?? []).map(entry => [entry.id, entry]))
    for (const entry of entries) {
      if ((newest.get(entry.id)?.version ?? 0) <= entry.version) newest.set(entry.id, entry)
    }
    const ordered = [...newest.values()].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    await vault.database.metadata.put({ key: documentCatalogKey, value: JSON.stringify(ordered) })
    await vault.database.metadata.put({ key: documentCatalogUpdatedKey, value: new Date().toISOString() })
    await checkBudget(vault.database)
  })
}

export function storeDocumentCopy(vault: ActiveVault, id: string, content: string) {
  return vault.commit(async () => {
    await vault.database.metadata.put({ key: documentCopyKey(id), value: content })
    await checkBudget(vault.database)
  })
}

export function releaseDocumentCopy(vault: ActiveVault, id: string) {
  return vault.commit(() => vault.database.metadata.delete(documentCopyKey(id)))
}
