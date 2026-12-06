import type { SupabaseClient } from '@supabase/supabase-js'
import type { Catalog, VaultScope } from './vault'
import { readPlantConfiguration } from './plant-configuration-reader'

const pageSize = 64
type Read<T> = (after: string) => PromiseLike<{ data: T[] | null; error: unknown }>
type RemoteAqueduct = { id: string; name: string; location: string }
type RemotePlant = { id: string; aqueduct_id: string; name: string }
type RemoteParameter = {
  id: string; plant_id: string; code: string; label: string; unit: string; required: boolean
  active: boolean; display_order: number; version: number; product_name: string | null
}
export class MembershipCheckError extends Error {
  constructor(readonly status: number) { super('No se pudo verificar la membresía en el servidor.') }
}
async function scan<T>(read: Read<T>, key: (row: T) => string, signal: AbortSignal) {
  const all: T[] = []
  let after = ''
  for (let page = 0; page < 100; page++) {
    signal.throwIfAborted()
    const { data, error } = await read(after)
    if (!data || error) throw new Error('No se pudo descargar el catálogo completo.')
    if (!data.length) return all
    all.push(...data)
    const last = key(data[data.length - 1])
    if (last <= after) throw new Error('El catálogo no conservó el orden de paginación.')
    after = last
  }
  throw new Error('El catálogo supera el límite local de descarga.')
}

export async function verifyMembership(client: SupabaseClient, scope: VaultScope, signal: AbortSignal) {
  const result = await client.from('organization_members').select('user_id,organization_id,role,active')
    .eq('user_id', scope.userId).eq('organization_id', scope.organizationId).abortSignal(signal).maybeSingle()
  if (result.error || signal.aborted) throw new MembershipCheckError(result.status)
  return result.data?.role === 'gestor' && result.data.active === true &&
    result.data.user_id === scope.userId && result.data.organization_id === scope.organizationId
}

export async function organizationCatalog(client: SupabaseClient, organizationId: string, signal: AbortSignal): Promise<Catalog> {
  const verifiedAt = Date.now()
  const [organization, aqueducts, plants] = await Promise.all([
    client.from('organizations').select('id,name').eq('id', organizationId).abortSignal(signal).single(),
    scan<RemoteAqueduct>(after => {
      const query = client.from('aqueducts').select('id,name,location').eq('organization_id', organizationId).order('id').limit(pageSize)
      return (after ? query.gt('id', after) : query).abortSignal(signal)
    }, row => row.id, signal),
    scan<RemotePlant>(after => {
      const query = client.from('plants').select('id,aqueduct_id,name').eq('organization_id', organizationId).order('id').limit(pageSize)
      return (after ? query.gt('id', after) : query).abortSignal(signal)
    }, row => row.id, signal),
  ])
  const first = plants[0] && await readPlantConfiguration(client, organizationId, plants[0].id, signal)
  const versions = new Map<string, number>()
  let parameters: RemoteParameter[] = []
  if (first) {
    for (const plant of plants) {
      const snapshot = plant.id === first.plantId ? first : await readPlantConfiguration(client, organizationId, plant.id, signal)
      if (!snapshot) throw new Error('El servidor no entregó una configuración completa.')
      versions.set(plant.id, snapshot.version)
      parameters.push(...snapshot.parameters.map(item => ({
        ...item, plant_id: plant.id, display_order: item.displayOrder, product_name: item.productName,
      })))
    }
  } else if (plants.length) {
    parameters = await scan<RemoteParameter>(after => {
      const query = client.from('plant_parameters').select('id,plant_id,code,label,unit,required,active,display_order,version,product_name')
        .eq('organization_id', organizationId).order('id').limit(pageSize)
      return (after ? query.gt('id', after) : query).abortSignal(signal)
    }, row => row.id, signal)
  }
  if (organization.error || organization.data?.id !== organizationId) throw new Error('No se pudo comprobar la organización del catálogo.')
  return {
    organization: { ...organization.data, isDemo: false },
    aqueducts: aqueducts.map(item => ({ ...item, organizationId })),
    plants: plants.map(item => ({
      id: item.id, aqueductId: item.aqueduct_id, name: item.name, parameterConfigVersion: versions.get(item.id),
    })),
    parameters: parameters.map(item => ({
      id: item.id, plantId: item.plant_id, code: item.code, label: item.label, unit: item.unit,
      required: item.required, active: item.active, displayOrder: item.display_order,
      version: item.version, productName: item.product_name ?? undefined,
    })),
    verifiedAt,
  }
}

export async function authorizedCatalog(client: SupabaseClient, userId: string, signal: AbortSignal) {
  const verifiedAt = Date.now()
  const allowed = await scan<{ organization_id: string }>(after => {
    const query = client.from('organization_members').select('organization_id').eq('user_id', userId)
      .eq('role', 'gestor').eq('active', true).order('organization_id').limit(pageSize)
    return (after ? query.gt('organization_id', after) : query).abortSignal(signal)
  }, row => row.organization_id, signal)
  const entries: Catalog[] = []
  for (const membership of allowed) {
    entries.push({ ...await organizationCatalog(client, membership.organization_id, signal), verifiedAt })
  }
  return entries.sort((a, b) => a.organization.name.localeCompare(b.organization.name, 'es-CO'))
}
