export type CommitKind = 'draft' | 'form' | 'sync' | 'catalog' | 'other'
type Stage = 'queued' | 'start' | 'memory' | 'snapshot' | 'ciphertext' | 'cas' | 'durable' | 'complete' | 'closed' | 'failed'
type Code = 'FORM_VALIDATION' | 'FORM_REQUIRED_RESPONSIBLE' | 'FORM_STALE_REVISION' | 'CONFLICT_REVIEW' |
  'CATALOG_MISMATCH' | 'VAULT_STALE' | 'VAULT_LOCKED' | 'VAULT_UNCONFIRMED' |
  'VAULT_CAPACITY' | 'DEXIE_PREMATURE_COMMIT' | 'DEXIE_TRANSACTION_INACTIVE' | 'DEXIE_CONSTRAINT' |
  'DEXIE_ABORT' | 'DEXIE_SUBTRANSACTION' | 'DEXIE_QUOTA' | 'DEXIE_TIMEOUT' | 'DEXIE_BULK' |
  'DEXIE_DATABASE_CLOSED' | 'DATA_CLONE' | 'UNKNOWN'
export class StorageFault extends Error {
  constructor(readonly code: Code, message: string, cause?: unknown) {
    super(message, { cause })
    this.name = 'StorageFault'
  }
}
const names: Record<string, Code> = {
  PrematureCommitError: 'DEXIE_PREMATURE_COMMIT', TransactionInactiveError: 'DEXIE_TRANSACTION_INACTIVE',
  ConstraintError: 'DEXIE_CONSTRAINT', AbortError: 'DEXIE_ABORT', SubTransactionError: 'DEXIE_SUBTRANSACTION',
  QuotaExceededError: 'DEXIE_QUOTA', TimeoutError: 'DEXIE_TIMEOUT', BulkError: 'DEXIE_BULK',
  DatabaseClosedError: 'DEXIE_DATABASE_CLOSED', DataCloneError: 'DATA_CLONE',
}
const allowedNames = new Set([...Object.keys(names), 'StorageFault', 'Error', 'TypeError', 'RangeError', 'ZodError', '$ZodError', 'InvalidStateError', 'InvalidAccessError', 'NotFoundError'])
export function classifyStorageError(error: unknown) {
  const source = error as { name?: unknown; cause?: unknown; inner?: unknown; failures?: { name?: unknown }[] } | undefined
  const name = typeof source?.name === 'string' && allowedNames.has(source.name) ? source.name : 'UnknownError'
  const nested = (source?.cause ?? source?.inner ?? source?.failures?.[0]) as { name?: unknown } | undefined
  const cause = typeof nested?.name === 'string' && allowedNames.has(nested.name) ? nested.name : undefined
  const code = error instanceof StorageFault ? error.code : names[name] ?? (cause && names[cause]) ?? 'UNKNOWN'
  return { name, code, ...(cause ? { cause } : {}) }
}

export function storageEvent(fields: { kind: CommitKind | 'lifecycle'; stage: Stage; ticket?: number; queued?: number; persisted?: boolean }, error?: unknown) {
  // Never include the error object, its message, stack, identifiers or record contents.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('xie:storage-diagnostic', {
      detail: { ...fields, ...(error === undefined ? {} : classifyStorageError(error)) },
    }))
  }
}
