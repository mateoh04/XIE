import type { Aggregate, Revision } from '../domain/models'
import type { Acknowledgement, JournalSnapshot } from '../domain/change-protocol'

export interface SyncRecord {
  entityId: string
  confirmedVersion: number
  remote?: JournalSnapshot
}
export interface ServerRevision extends Revision { entityId: string }
export interface RetryState { operationId: string; entityId: string; dueAt: number; message: string }
export interface ReviewRecord {
  entityId: string
  type: 'conflict' | 'configuration_conflict' | 'validation_error' | 'protocol_error' | 'divergence'
  detectedAt: string
  code?: string
  local: Aggregate
  revisions: Revision[]
  pendingIds: string[]
  remote?: JournalSnapshot
  remoteVersion?: number
}
export type StoredAcknowledgement = Acknowledgement
