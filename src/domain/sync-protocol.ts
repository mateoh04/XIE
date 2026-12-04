import type { Scope } from './models'

/** Wire representation. The local outbox and its revision remain separate objects. */
export interface RemoteMeasurement {
  id: string
  parameterId: string
  parameterCode: string
  parameterLabel: string
  parameterVersion: number
  value: number
  unit: string
  productName?: string | null
  samplingPoint?: string | null
}

export interface RemoteRecord {
  recordedAt: string
  responsibleName: string
  notes: string
  maintenanceDescription: string
}

export interface ApplyOperationLogRequest extends Scope {
  protocolVersion: 1
  operationId: string
  entityId: string
  operationType: 'create' | 'update'
  baseVersion: number
  targetVersion: number
  record: RemoteRecord
  measurements: RemoteMeasurement[]
  revisionId: string
  reason: string
  clientChangedAt: string
}

export interface RemoteSnapshot {
  log: RemoteRecord & Scope & { id: string; createdAt: string; updatedAt: string; version: number }
  measurements: (RemoteMeasurement & { productName: string | null; samplingPoint: string | null })[]
}

export type ApplyOperationLogResponse =
  | { status: 'applied' | 'already_applied'; operationId: string; entityId: string; serverVersion: number; revisionId: string; appliedAt: string }
  | { status: 'conflict'; code: 'version_mismatch'; operationId: string; entityId: string; serverVersion: number; serverSnapshot: RemoteSnapshot }
  | { status: 'conflict'; code: 'not_found'; operationId: string; entityId: string; serverVersion: null; serverSnapshot: null }
  | { status: 'configuration_conflict'; code: 'snapshot_mismatch' | 'unverified_parameter_version'; operationId: string; entityId: string; parameterId: string }
  | { status: 'validation_error'; code: 'invalid_request' | 'operation_id_reused' | 'required_measurement_missing' | 'parameter_outside_plant' | 'aggregate_constraint' }
  | { status: 'forbidden' }
