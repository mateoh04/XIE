import { activityRequest, type Activity, type ActivityRequest } from '../domain/obligations'
import type { XieDatabase } from './database'
import type { ActiveVault } from './vault'

const key = 'obligations:catalog'
export interface CalendarCache {
  activities: Activity[]
  updatedAt?: string
  pending?: { request: ActivityRequest; conflict: boolean }
}

export async function readCalendar(db: XieDatabase): Promise<CalendarCache> {
  const row = await db.metadata.get(key)
  return row ? JSON.parse(row.value) as CalendarCache : { activities: [] }
}

export function updateCalendar(vault: ActiveVault, update: (state: CalendarCache) => CalendarCache) {
  return vault.commit(async () => {
    const value = JSON.stringify(update(await readCalendar(vault.database)))
    if (new TextEncoder().encode(JSON.stringify({ key, value })).byteLength > 1024 * 1024) {
      throw new Error('Se alcanzó el límite local de actividades. Se conservó la copia anterior.')
    }
    await vault.database.metadata.put({ key, value })
  })
}

export function mergeActivities(state: CalendarCache, items: Activity[]) {
  const rows = new Map(state.activities.map(item => [item.id, item]))
  for (const item of items) if ((rows.get(item.id)?.version ?? 0) <= item.version) rows.set(item.id, item)
  return [...rows.values()]
}

export function stageActivity(vault: ActiveVault, request: ActivityRequest, replaces?: string) {
  return updateCalendar(vault, state => {
    if (state.pending?.request.requestId !== replaces || (replaces && !state.pending?.conflict)) {
      throw new Error('Primero revisa la solicitud pendiente.')
    }
    return { ...state, pending: { request: activityRequest.parse(request), conflict: false } }
  })
}
