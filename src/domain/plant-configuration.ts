import { z } from 'zod'

const id = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
const version = z.number().int().min(1).max(2147483647)
const trim = (value: string) => value.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '')
const text = (min: number, max: number) => z.string().transform(trim).refine(value => {
  const length = [...value].length
  return !value.includes('\0') && length >= min && length <= max
})
const change = z.strictObject({
  action: z.enum(['create', 'update']), id, code: z.string().regex(/^[a-z][a-z0-9_]{0,99}$/),
  label: text(1, 300), unit: text(0, 100), required: z.boolean(), active: z.boolean(),
  displayOrder: z.number().int().min(0).max(9999),
  productName: text(0, 300).nullable().transform(value => value || null),
})
export const plantConfigurationRequest = z.strictObject({
  protocolVersion: z.literal(1), requestId: id, organizationId: id, plantId: id, expectedVersion: version,
  changes: z.array(change).min(1).max(50), reason: text(1, 1000),
}).refine(({ changes }) => new Set(changes.map(item => item.id)).size === changes.length &&
  new Set(changes.map(item => item.code)).size === changes.length)

export type PlantConfigurationRequest = z.input<typeof plantConfigurationRequest>
const forbidden = z.strictObject({ status: z.literal('forbidden') })
const invalid = z.strictObject({ status: z.literal('validation_error'), code: z.literal('invalid_request') })
export const plantConfigurationResult = z.union([
  forbidden, invalid,
  z.strictObject({ status: z.literal('validation_error'), code: z.literal('request_id_reused') }),
  z.strictObject({ status: z.literal('conflict'), version }),
  z.strictObject({ status: z.enum(['applied', 'already_applied']), requestId: id, version, changed: z.boolean() }),
])

const parameter = z.strictObject({
  id, code: z.string(), label: z.string(), unit: z.string(), required: z.boolean(), active: z.boolean(),
  displayOrder: z.number().int(), productName: z.string().nullable(), version,
})
export const plantConfigurationSnapshot = z.union([forbidden, z.strictObject({
  status: z.literal('ok'), organizationId: id, plantId: id, version, canManage: z.boolean(), parameters: z.array(parameter),
})])
export const plantConfigurationHistory = z.union([forbidden, invalid, z.strictObject({
  status: z.literal('ok'), revisions: z.array(z.strictObject({
    organizationId: id, plantId: id, requestId: id, actorId: id, changedAt: z.iso.datetime({ offset: true }),
    reason: z.string(), previousVersion: version, version, before: z.array(parameter), after: z.array(parameter),
  })).max(10),
})])
