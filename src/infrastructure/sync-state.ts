import type { Aggregate, Revision } from '../domain/models'
import type { Acknowledgement, JournalSnapshot, Retirement } from '../domain/change-protocol'
import type { OutboxOperation } from '../domain/models'
import type { Draft } from './database'
import type { ApplyOperationLogRequest } from '../domain/sync-protocol'

export interface SyncRecord {
  entityId: string
  confirmedVersion: number
  remote?: JournalSnapshot
}
export interface ServerRevision extends Revision { entityId: string }
export interface RetryState { operationId: string; entityId: string; dueAt: number; message: string }
export interface ReviewRecord {
  id?: string
  entityId: string
  type: 'conflict' | 'configuration_conflict' | 'validation_error' | 'protocol_error' | 'divergence' | 'authorization_error'
  detectedAt: string
  code?: string
  local: Aggregate
  revisions: Revision[]
  pendingIds: string[]
  remote?: JournalSnapshot
  remoteVersion?: number
}
export type StoredAcknowledgement = Acknowledgement
export type ResolutionStrategy = 'server' | 'reapply' | 'manual'
export interface ConflictArchive {
  id: string
  entityId: string
  organizationId: string
  conflict: ReviewRecord
  remote?: JournalSnapshot
  strategy: ResolutionStrategy
  reason: string
  actorId: string
  resolvedAt: string
  operations: OutboxOperation[]
  requests?: ApplyOperationLogRequest[]
  retirements?: Retirement[]
  draft?: Draft
  supersededIds: string[]
  newOperationId?: string
  newRevisionId?: string
}
