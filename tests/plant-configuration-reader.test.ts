import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { readPlantConfiguration, readPlantRevisions } from '../src/infrastructure/plant-configuration-reader'

const organization = '11111111-1111-4111-8111-111111111111'
const plant = '22222222-2222-4222-8222-222222222222'
const signal = new AbortController().signal
const snapshot = { status: 'ok', organizationId: organization, plantId: plant, version: 2, canManage: false, parameters: [] }
function connection(status: number, data: unknown = null, code?: string) {
  const rpc = vi.fn(() => ({
    abortSignal: vi.fn().mockResolvedValue({ status, data, error: code ? { code } : null }),
  }))
  return { rpc, client: { rpc } as unknown as SupabaseClient }
}

describe('lector de configuración PTAP', () => {
  it('acepta una instantánea del alcance solicitado y conserva su versión', async () => {
    const { client, rpc } = connection(200, snapshot)
    await expect(readPlantConfiguration(client, organization, plant, signal)).resolves.toEqual(snapshot)
    expect(rpc).toHaveBeenCalledWith('read_plant_parameter_config', { organization, plant })
  })

  it('usa el catálogo anterior únicamente ante ausencia explícita del RPC', async () => {
    await expect(readPlantConfiguration(connection(404, null, 'PGRST202').client, organization, plant, signal)).resolves.toBeUndefined()
    for (const [status, code] of [[404, 'OTHER'], [401, 'PGRST301'], [0, ''], [500, 'PGRST202']] as const) {
      await expect(readPlantConfiguration(connection(status, null, code).client, organization, plant, signal)).rejects.toThrow()
    }
  })

  it('rechaza el acceso denegado, otro alcance y respuestas incompletas', async () => {
    for (const data of [{ status: 'forbidden' }, { ...snapshot, plantId: organization }, { status: 'ok' }]) {
      await expect(readPlantConfiguration(connection(200, data).client, organization, plant, signal)).rejects.toThrow()
    }
  })

  it('exige revisiones consecutivas y del alcance solicitado', async () => {
    const revision = { organizationId: organization, plantId: plant, requestId: plant, actorId: plant, previousVersion: 1,
      version: 2, reason: 'Prueba ficticia', changedAt: '2026-12-05T15:00:00+00:00', before: [], after: [] }
    const history = (item: typeof revision) => connection(200, { status: 'ok', revisions: [item] }).client
    await expect(readPlantRevisions(history(revision), organization, plant, 1, signal)).resolves.toEqual([revision])
    await expect(readPlantRevisions(history({ ...revision, version: 3 }), organization, plant, 1, signal)).rejects.toThrow()
    await expect(readPlantRevisions(history({ ...revision, organizationId: plant }), organization, plant, 1, signal)).rejects.toThrow()
  })
})
