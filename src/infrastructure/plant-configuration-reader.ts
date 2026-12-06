import type { SupabaseClient } from '@supabase/supabase-js'
import { plantConfigurationHistory, plantConfigurationSnapshot } from '../domain/plant-configuration'

export async function readPlantConfiguration(client: SupabaseClient, organization: string, plant: string, signal: AbortSignal,
  endpoint: 'read_plant_parameter_config' | 'read_manageable_plant_configuration' = 'read_plant_parameter_config') {
  const result = await client.rpc(endpoint, { organization, plant }).abortSignal(signal)
  signal.throwIfAborted()
  if (result.status === 404 && result.error?.code === 'PGRST202') return undefined
  const parsed = plantConfigurationSnapshot.safeParse(result.data)
  if (result.error || !parsed.success || parsed.data.status !== 'ok' ||
      parsed.data.organizationId !== organization || parsed.data.plantId !== plant) {
    throw new Error('No se pudo verificar la configuración de la planta.')
  }
  const { parameters } = parsed.data
  if (new Set(parameters.map(item => item.id)).size !== parameters.length ||
      new Set(parameters.map(item => item.code)).size !== parameters.length) {
    throw new Error('La configuración de la planta contiene parámetros duplicados.')
  }
  return parsed.data
}

export async function readPlantRevisions(client: SupabaseClient, organization: string, plant: string, afterVersion: number, signal: AbortSignal) {
  const result = await client.rpc('read_plant_parameter_revisions', { organization, plant, after_version: afterVersion }).abortSignal(signal)
  signal.throwIfAborted()
  const parsed = plantConfigurationHistory.safeParse(result.data)
  if (result.error || !parsed.success || parsed.data.status !== 'ok' ||
      parsed.data.revisions.some((item, index, items) => item.organizationId !== organization || item.plantId !== plant ||
        item.previousVersion !== (items[index - 1]?.version ?? afterVersion) || item.version !== item.previousVersion + 1)) {
    throw new Error('No se pudo verificar el historial de la planta.')
  }
  return parsed.data.revisions
}
