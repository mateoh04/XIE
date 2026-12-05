import { z } from 'zod'
import type { Parameter } from './models'
import { operationalTime } from './time'

const requiredText = z.string().trim().min(1, 'Completa los campos obligatorios.')
export const logSchema = z.object({
  organizationId: z.uuid(), aqueductId: z.uuid(), plantId: z.uuid(),
  date: z.iso.date({ error: 'Ingresa una fecha válida.' }),
  time: z.iso.time({ precision: -1, error: 'Ingresa una hora válida.' }),
  responsibleName: requiredText, notes: z.string().trim(), maintenanceDescription: z.string().trim(),
  readings: z.record(z.string(), z.object({
    value: z.string(), productName: z.string().trim().optional(),
  })),
})
export type LogInput = z.input<typeof logSchema>
export const correctionReason = requiredText

export function parseDecimal(raw: string) {
  const value = raw.trim()
  if (!value) return undefined
  if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(value)) throw new Error('Ingresa un número válido.')
  const parsed = Number(value.replace(',', '.'))
  if (!Number.isFinite(parsed)) throw new Error('Ingresa un número finito.')
  return parsed
}

export function validateLog(input: LogInput) {
  const result = logSchema.safeParse(input)
  if (!result.success) throw new Error(result.error.issues[0].message, { cause: result.error })
  return { ...result.data, recordedAt: operationalTime(result.data.date, result.data.time) }
}

export function validateReading(parameter: Pick<Parameter, 'label' | 'code' | 'required'>, reading?: LogInput['readings'][string]) {
  let value: number | undefined
  try {
    value = parseDecimal(reading?.value ?? '')
  } catch (error) {
    throw new Error(parameter.label + '. ' + (error as Error).message)
  }
  if (value === undefined && parameter.required) throw new Error('Completa el parámetro ' + parameter.label + '.')
  if (value !== undefined && parameter.code === 'dosage' && !reading?.productName) throw new Error('Identifica el producto de dosificación.')
  return value
}
