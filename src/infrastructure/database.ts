import Dexie, { type Table } from 'dexie'
import type { Aqueduct, Log, Measurement, Organization, OutboxOperation, Parameter, Plant, Revision } from '../domain/models'
import type { LogInput } from '../domain/validation'

export interface Draft {
  id: string; input: LogInput; reason: string; expectedVersion?: number; parameterSignature: string; writeId?: string
}
export class XieDatabase extends Dexie {
  organizations!: Table<Organization, string>
  aqueducts!: Table<Aqueduct, string>
  plants!: Table<Plant, string>
  plantParameters!: Table<Parameter, string>
  operationLogs!: Table<Log, string>
  measurements!: Table<Measurement, string>
  logRevisions!: Table<Revision, string>
  outbox!: Table<OutboxOperation, string>
  metadata!: Table<{ key: string; value: string }, string>
  drafts!: Table<Draft, string>

  constructor(name = 'xie', options?: ConstructorParameters<typeof Dexie>[1]) {
    super(name, options)
    this.version(1).stores({
      organizations: 'id', aqueducts: 'id, organizationId', plants: 'id, aqueductId',
      plantParameters: 'id, plantId',
      operationLogs: 'id, organizationId, plantId, [plantId+recordedAt], [plantId+createdAt]',
      measurements: 'id, logId, &[logId+parameterId]',
      logRevisions: 'id, logId, &[logId+version]',
      outbox: 'operationId, entityId, [organizationId+status], &[entityId+targetVersion]',
      metadata: 'key', drafts: 'id',
    })
  }
}
export const db = new XieDatabase()
