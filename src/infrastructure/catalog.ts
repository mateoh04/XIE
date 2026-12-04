import type { SupabaseClient } from '@supabase/supabase-js'
import type { Catalog } from './vault'

interface RemoteParameter {
  id: string; code: string; label: string; unit: string; required: boolean; active: boolean
  display_order: number; version: number; product_name: string | null
}

export async function authorizedCatalog(client: SupabaseClient, userId: string, signal: AbortSignal) {
  const verifiedAt = Date.now()
  const [memberships, organizations] = await Promise.all([
    client.from('organization_members').select('organization_id').eq('user_id', userId)
      .eq('role', 'gestor').eq('active', true).abortSignal(signal),
    client.from('organizations').select(
      'id,name,aqueducts(id,name,location,plants(id,name,plant_parameters(id,code,label,unit,required,active,display_order,version,product_name)))',
    ).order('name').abortSignal(signal),
  ])
  if (memberships.error || organizations.error || signal.aborted) {
    throw new Error('No se pudo verificar el acceso al catálogo en línea.')
  }
  const allowed = new Set(memberships.data.map(row => row.organization_id))
  return organizations.data.filter(row => allowed.has(row.id)).map((row): Catalog => ({
    organization: { id: row.id, name: row.name, isDemo: false },
    aqueducts: row.aqueducts.map(item => ({
      id: item.id, organizationId: row.id, name: item.name, location: item.location,
    })),
    plants: row.aqueducts.flatMap(item => item.plants.map(plant => ({ id: plant.id, aqueductId: item.id, name: plant.name }))),
    parameters: row.aqueducts.flatMap(item => item.plants.flatMap(plant => plant.plant_parameters.map((parameter: RemoteParameter) => ({
      id: parameter.id, plantId: plant.id, code: parameter.code, label: parameter.label, unit: parameter.unit,
      required: parameter.required, active: parameter.active, displayOrder: parameter.display_order,
      version: parameter.version, productName: parameter.product_name ?? undefined,
    })))),
    verifiedAt,
  }))
}
