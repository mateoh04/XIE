export interface Organization { id: string; name: string; isDemo: boolean }
export interface Aqueduct { id: string; organizationId: string; name: string; location: string }
export interface Plant { id: string; aqueductId: string; name: string; available?: boolean; parameterConfigVersion?: number }
export interface Parameter {
  id: string; plantId: string; code: string; label: string; unit: string
  required: boolean; active: boolean; displayOrder: number; version: number; productName?: string
}
export interface Scope { organizationId: string; aqueductId: string; plantId: string }
export interface Log extends Scope {
  id: string; recordedAt: string; responsibleName: string; notes: string; maintenanceDescription: string
  createdAt: string; updatedAt: string; version: number; seeded: boolean
  originalRequiredParameterIds?: string[] | null
}
export interface Measurement {
  id: string; logId: string; parameterId: string; parameterCode: string; parameterLabel: string
  parameterVersion: number; value: number; unit: string; productName?: string; samplingPoint?: string
}
export interface Aggregate { log: Log; measurements: Measurement[] }
export interface Revision { id: string; logId: string; version: number; changedAt: string; changedBy: string; reason: string; snapshot: Aggregate }
export interface OutboxOperation {
  operationId: string; organizationId: string; entityType: 'operationLog'; entityId: string
  operationType: 'create' | 'update'; payload: Aggregate; baseVersion: number; targetVersion: number
  createdAt: string; attempts: number; status: 'pending'; lastError: string | null
}
