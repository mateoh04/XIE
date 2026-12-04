import type { Aggregate, OutboxOperation } from '../domain/models'

export type SyncResult =
  | { status: 'acknowledged'; operationId: string; serverVersion: number }
  | { status: 'conflict'; operationId: string; serverVersion: number; serverSnapshot: Aggregate }

export interface SyncAdapter {
  apply(operation: OutboxOperation): Promise<SyncResult>
}
