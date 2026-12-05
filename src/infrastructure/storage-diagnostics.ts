import { ZodError } from 'zod'

export type CommitKind = 'draft' | 'form' | 'sync' | 'catalog' | 'other'
type Stage = 'queued' | 'start' | 'memory' | 'snapshot' | 'ciphertext' | 'cas' | 'durable' | 'complete' | 'closed' | 'failed'
type Code = 'FORM_LOG_VALIDATION' | 'FORM_READING_VALIDATION' | 'FORM_TRANSPORT_VALIDATION' |
  'FORM_CORRECTION_REASON' | 'FORM_REQUIRED_RESPONSIBLE' | 'FORM_STALE_REVISION' | 'CONFLICT_REVIEW' |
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
const schemaFields = new Set([
  'organizationId', 'aqueductId', 'plantId', 'date', 'time', 'responsibleName', 'notes',
  'maintenanceDescription', 'readings', 'value', 'productName', 'protocolVersion', 'operationId',
  'entityId', 'operationType', 'baseVersion', 'targetVersion', 'record', 'recordedAt',
  'measurements', 'id', 'parameterId', 'parameterCode', 'parameterLabel', 'parameterVersion',
  'unit', 'samplingPoint', 'revisionId', 'reason', 'clientChangedAt',
])
function validationIssues(error: unknown) {
  const nested = error instanceof Error ? error.cause : undefined
  const zod = error instanceof ZodError ? error : nested instanceof ZodError ? nested : undefined
  return zod?.issues.slice(0, 8).map(({ path, code }) => ({
    path: path.map((part, index) => {
      // The readings record uses parameter identifiers as dynamic keys.
      if (index === 1 && path[0] === 'readings') return '*'
      return typeof part === 'number' || (typeof part === 'string' && schemaFields.has(part)) ? part : '*'
    }),
    code,
  }))
}
export function classifyStorageError(error: unknown) {
  const source = error as { name?: unknown; cause?: unknown; inner?: unknown; failures?: { name?: unknown }[] } | undefined
  const name = typeof source?.name === 'string' && allowedNames.has(source.name) ? source.name : 'UnknownError'
  const nested = (source?.cause ?? source?.inner ?? source?.failures?.[0]) as { name?: unknown } | undefined
  const cause = typeof nested?.name === 'string' && allowedNames.has(nested.name) ? nested.name : undefined
  const code = error instanceof StorageFault ? error.code : names[name] ?? (cause && names[cause]) ?? 'UNKNOWN'
  const issues = error instanceof StorageFault ? validationIssues(error.cause) : undefined
  return { name, code, ...(cause ? { cause } : {}), ...(issues ? { issues } : {}) }
}

export function storageEvent(fields: { kind: CommitKind | 'lifecycle'; stage: Stage; ticket?: number; queued?: number; persisted?: boolean }, error?: unknown) {
  // Never include the error object, its message, stack, identifiers or record contents.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('xie:storage-diagnostic', {
      detail: { ...fields, ...(error === undefined ? {} : classifyStorageError(error)) },
    }))
  }
}
