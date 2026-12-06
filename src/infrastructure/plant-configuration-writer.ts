import { plantConfigurationRequest, type PlantConfigurationRequest } from '../domain/plant-configuration'
import { openSyncTransport } from './sync-transport'
import { scopeKey, type ActiveVault } from './vault'

export const configurationRequestKey = (plant: string) => 'sync:plant-configuration-request:' + plant

export async function savePlantConfiguration(vault: ActiveVault, plant: string, proposed: PlantConfigurationRequest | undefined,
  signal: AbortSignal, connect = openSyncTransport) {
  if (!navigator.onLine || !navigator.locks) throw new Error('Conéctate para editar la configuración.')
  return navigator.locks.request('xie:sync:' + scopeKey(vault.scope), { signal }, async () => {
    await vault.assertCurrent()
    const transport = await connect(vault.scope, signal)
    const db = vault.database
    const key = configurationRequestKey(plant)
    const stored = await db.metadata.get(key)
    if (stored && proposed) throw new Error('Primero verifica el resultado de la solicitud pendiente.')
    const request = plantConfigurationRequest.parse(stored ? JSON.parse(stored.value) : proposed)
    if (request.plantId !== plant || request.organizationId !== vault.scope.organizationId) {
      throw new Error('La solicitud no corresponde a este espacio.')
    }
    const current = await transport.configurationForEditing(plant)
    if (!current?.canManage) throw new Error('El servidor no autoriza la edición de esta planta.')
    if (!stored && current.version !== request.expectedVersion) {
      await vault.refreshCatalog(await transport.catalog())
      throw new Error('La configuración cambió. Consulta la versión vigente y vuelve a revisar el cambio.')
    }
    const serialized = JSON.stringify(request)
    if (!stored) await vault.commit(() => db.metadata.add({ key, value: serialized }), 'sync')
    signal.throwIfAborted()
    const result = await transport.applyConfiguration(request)
    if (result.status === 'forbidden' || (result.status === 'validation_error' && result.code === 'request_id_reused')) {
      throw new Error('No se pudo confirmar la solicitud. Se conserva para revisión.')
    }
    const catalog = await transport.catalog()
    const version = catalog.plants.find(item => item.id === plant)?.parameterConfigVersion
    if (version === undefined || ('version' in result && version < result.version)) {
      throw new Error('La solicitud sigue pendiente de confirmar en la copia local.')
    }
    signal.throwIfAborted()
    await vault.refreshCatalog(catalog)
    await vault.commit(async () => {
      if ((await db.metadata.get(key))?.value !== (stored?.value ?? serialized)) {
        throw new Error('La solicitud pendiente cambió en otra pestaña.')
      }
      await db.metadata.delete(key)
    }, 'sync')
    return result
  })
}
