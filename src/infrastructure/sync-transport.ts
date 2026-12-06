import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { ApplyOperationLogRequest } from '../domain/sync-protocol'
import { parsePage, parsePush, SyncProtocolError } from '../domain/change-protocol'
import { MembershipCheckError, organizationCatalog, verifyMembership } from './catalog'
import { config, supabase } from './supabase'
import type { VaultScope } from './vault'
import { readPlantConfiguration, readPlantRevisions } from './plant-configuration-reader'
import { plantConfigurationResult, type PlantConfigurationRequest } from '../domain/plant-configuration'
import { documentResponse } from '../domain/documents'
import { activityResponse, type ActivityRequest } from '../domain/obligations'

export class SyncFault extends Error {
  constructor(readonly kind: 'transient' | 'session' | 'revoked', message: string) { super(message) }
}

export async function openSyncTransport(scope: VaultScope, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!config || !supabase) throw new SyncFault('session', 'Inicia sesión para sincronizar.')
  const { data, error } = await supabase.auth.getSession()
  signal.throwIfAborted()
  if (error || !data.session || data.session.user.id !== scope.userId) {
    throw new SyncFault('session', 'Inicia sesión con la cuenta de este espacio para sincronizar.')
  }
  const token = data.session.access_token
  // Bind all requests in this cycle to the verified workspace account, even if the SDK session changes.
  const client = createClient(config.url, config.key, {
    accessToken: async () => {
      signal.throwIfAborted()
      return token
    },
  })
  const deadline = () => AbortSignal.any([signal, AbortSignal.timeout(12000)])
  const membership = async () => {
    const authorized = await verifyMembership(client, scope, deadline()).catch(error => {
      if (error instanceof MembershipCheckError && error.status === 401) {
        throw new SyncFault('session', 'Inicia sesión para sincronizar.')
      }
      throw new SyncFault('transient', 'No se pudo verificar la membresía en el servidor.')
    })
    signal.throwIfAborted()
    if (!authorized) throw new SyncFault('revoked', 'Se requiere verificar el acceso en línea.')
  }
  await membership()
  function checkError(result: { error: unknown; status: number }) {
    signal.throwIfAborted()
    if (!result.error) return
    if (result.status === 401) throw new SyncFault('session', 'Inicia sesión para sincronizar.')
    if (result.status === 0 || result.status === 408 || result.status === 429 || result.status >= 500) {
      throw new SyncFault('transient', 'No se pudo conectar con el servidor. Vuelve a intentar.')
    }
    throw new SyncProtocolError()
  }
  return {
    membership,
    async activities(request?: ActivityRequest) {
      const result = await client.rpc('manage_organization_activity', {
        organization: scope.organizationId, action: request ? 'save' : 'list', request: request ?? {},
      }).abortSignal(deadline())
      signal.throwIfAborted()
      if (result.status === 404 && result.error?.code === 'PGRST202') return undefined
      checkError(result)
      const parsed = activityResponse.safeParse(result.data)
      if (!parsed.success) throw new SyncProtocolError()
      const value = parsed.data
      const items = value.status === 'listed' ? value.activities : value.status === 'saved' ? [value.activity] : []
      if (items.some(item => item.organizationId !== scope.organizationId) ||
          new Set(items.map(item => item.id)).size !== items.length ||
          (value.status === 'saved' && (!request || value.requestId !== request.requestId || value.activity.id !== request.id ||
            value.activity.version !== request.expectedVersion + 1))) throw new SyncProtocolError()
      return value
    },
    async documents(action: 'list' | 'download' | 'create' | 'update', request: object = {}) {
      const result = await client.rpc('manage_organization_document', {
        organization: scope.organizationId, action, request,
      }).abortSignal(deadline())
      signal.throwIfAborted()
      if (result.status === 404 && result.error?.code === 'PGRST202') return undefined
      checkError(result)
      const parsed = documentResponse.safeParse(result.data)
      if (!parsed.success) throw new SyncProtocolError()
      const value = parsed.data
      const entries = value.status === 'listed' ? value.documents : value.status === 'saved' ? [value.document] : []
      if (entries.some(item => item.organizationId !== scope.organizationId) ||
          new Set(entries.map(item => item.id)).size !== entries.length) throw new SyncProtocolError()
      return value
    },
    async catalog() { return organizationCatalog(client, scope.organizationId, deadline()) },
    async configurationHistory(plant: string, afterVersion: number) {
      const snapshot = await readPlantConfiguration(client, scope.organizationId, plant, deadline())
      if (!snapshot) throw new Error('El historial de configuración no está disponible en este servidor.')
      return readPlantRevisions(client, scope.organizationId, plant, afterVersion, deadline())
    },
    async configurationForEditing(plant: string) {
      return readPlantConfiguration(client, scope.organizationId, plant, deadline(), 'read_manageable_plant_configuration')
    },
    async applyConfiguration(request: PlantConfigurationRequest) {
      const result = await client.rpc('apply_plant_parameter_config', { request }).abortSignal(deadline())
      checkError(result)
      const parsed = plantConfigurationResult.safeParse(result.data)
      if (!parsed.success || ('requestId' in parsed.data &&
          (parsed.data.requestId !== request.requestId || parsed.data.version !== request.expectedVersion + Number(parsed.data.changed)))) {
        throw new SyncProtocolError()
      }
      return parsed.data
    },
    async originalRequirements(ids: string[]) {
      const result = await client.from('operation_logs').select('id,original_required_parameter_ids')
        .eq('organization_id', scope.organizationId).in('id', ids).abortSignal(deadline())
      signal.throwIfAborted()
      if (result.status === 400 && result.error?.code === '42703') return undefined
      checkError(result)
      const parsed = z.array(z.object({
        id: z.uuid(), original_required_parameter_ids: z.array(z.uuid()).nullable(),
      })).safeParse(result.data)
      if (!parsed.success || parsed.data.length !== ids.length ||
          new Set(parsed.data.map(row => row.id)).size !== ids.length ||
          parsed.data.some(row => !ids.includes(row.id))) throw new SyncProtocolError()
      return parsed.data
    },
    async push(request: ApplyOperationLogRequest) {
      const result = await client.rpc('apply_operation_log', { request }).abortSignal(deadline())
      checkError(result)
      return parsePush(result.data, request)
    },
    async recoverReceipt(request: ApplyOperationLogRequest) {
      const result = await client.rpc('recover_operation_log_receipt', { request }).abortSignal(deadline())
      checkError(result)
      if (JSON.stringify(result.data) === '{"status":"no_receipt"}') return undefined
      const response = parsePush(result.data, request)
      if (response.status === 'already_applied') return response
      throw new SyncProtocolError()
    },
    async resolveOrRetire(request: ApplyOperationLogRequest) {
      const result = await client.rpc('resolve_or_retire_operation_log', { request }).abortSignal(deadline())
      checkError(result)
      const response = parsePush(result.data, request)
      if (response.status === 'retired' || response.status === 'already_applied') return response
      throw new SyncProtocolError()
    },
    async pull(after: string, limit: number) {
      const result = await client.rpc('pull_operation_log_changes', {
        organization: scope.organizationId, cursor_position: after, page_size: limit,
      }).abortSignal(deadline())
      checkError(result)
      return parsePage(result.data, scope.organizationId, after, limit)
    },
  }
}
export type SyncTransport = Awaited<ReturnType<typeof openSyncTransport>>
