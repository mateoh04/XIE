import { z } from 'zod'
import { documentFields, type DocumentEntry } from './documents'
import { localTime } from './time'

export const activityFields = documentFields.pick({ category: true, aqueductId: true, plantId: true }).extend({
  title: z.string().trim().min(1).max(160), description: z.string().trim().max(800),
  responsible: z.string().trim().max(120), dueDate: z.iso.date(),
  documentId: z.uuid().nullable(), state: z.enum(['pending', 'completed', 'archived']),
})
export const activityEntry = activityFields.extend({
  id: z.uuid(), organizationId: z.uuid(), createdBy: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }), updatedAt: z.iso.datetime({ offset: true }),
  completedAt: z.iso.datetime({ offset: true }).nullable(), version: z.int().positive(),
})
export const activityRequest = z.strictObject({
  id: z.uuid(), requestId: z.uuid(), expectedVersion: z.int().nonnegative(), fields: activityFields,
})
export const activityResponse = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('listed'), activities: z.array(activityEntry).max(500) }),
  z.strictObject({ status: z.literal('saved'), requestId: z.uuid(), activity: activityEntry }),
  z.strictObject({ status: z.enum(['invalid', 'forbidden', 'conflict', 'id_reused', 'quota']) }),
])
export type Activity = z.infer<typeof activityEntry>
export type ActivityFields = z.infer<typeof activityFields>
export type ActivityRequest = z.infer<typeof activityRequest>
export type ObligationOrigin = 'document' | 'manual' | 'regulatory'

export const bogotaDay = (now?: Date) => localTime(now).slice(0, 10)
const civil = (date: string) => new Date(date + 'T00:00:00Z')
const ymd = (date: Date) => date.toISOString().slice(0, 10)
export function shiftDay(day: string, amount: number) {
  const date = civil(day)
  date.setUTCDate(date.getUTCDate() + amount)
  return ymd(date)
}
export function shiftMonth(month: string, amount: number) {
  const date = civil(month + '-01')
  date.setUTCMonth(date.getUTCMonth() + amount)
  return ymd(date).slice(0, 7)
}
export function calendarDays(month: string) {
  const first = month + '-01'
  const offset = (civil(first).getUTCDay() + 6) % 7
  const days = Number(shiftDay(shiftMonth(month, 1) + '-01', -1).slice(-2))
  return Array.from({ length: offset + days }, (_, index) => index < offset ? null : shiftDay(first, index - offset))
}
export function temporalState(date: string, state: ActivityFields['state'], today: string):
  'overdue' | 'today' | 'soon' | 'future' | 'completed' | 'archived' {
  if (state !== 'pending') return state
  if (date < today) return 'overdue'
  if (date === today) return 'today'
  if (date <= shiftDay(today, 7)) return 'soon'
  return 'future'
}
export function documentDeadlines(documents: DocumentEntry[]) {
  return documents.flatMap(document => !document.archived && document.expiresOn ? [{
    id: document.id, source: 'document' as const, date: document.expiresOn, title: document.title,
    category: document.category, aqueductId: document.aqueductId, plantId: document.plantId,
  }] : [])
}
