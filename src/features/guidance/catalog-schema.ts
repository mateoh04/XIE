import { z } from 'zod'

const categories = ['control', 'ambiental', 'calidad', 'distrital', 'interna', 'informes'] as const
const text = z.string().min(1)
const category = z.enum(categories)
const id = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)+$/)
const https = z.url({ protocol: /^https$/ })
const date = z.iso.date()
const hints = z.strictObject({
  canCalculateAutomatically: z.literal(false), requiresUserConfirmation: z.literal(true), suggestedReminderType: text,
})
const procedure = z.strictObject({
  id, name: text, simpleExplanation: text, competentEntity: text,
  applicabilityConditions: z.array(text), exceptions: z.array(text), requirements: z.array(text), steps: z.array(text),
  documentsAndForms: z.array(z.strictObject({ name: text, type: text, downloadUrl: https.nullable(), status: text })),
  periodicity: text, articleAndPage: text, limitations: z.array(text),
  xieIntegration: z.strictObject({ documentCategory: category, suggestedArtifacts: z.array(text), calendar: hints }),
  verificationStatus: text, sourceReferences: z.array(id).min(1), sourcePage: text,
  priority: z.enum(['high', 'critical', 'medium']), publicationStatus: z.enum(['ready', 'draft']),
  classification: z.enum(['recommended_practice', 'unverified', 'institutional_procedure', 'conditional_obligation']),
})
const source = z.strictObject({
  id, title: text, sourceType: text, issuingEntity: text, publicationDate: date.nullable(),
  attachedFile: text.nullable(), consultationLevel: text, pagesConsulted: text, legalValidityStatus: text, validityNotes: text,
  verifiedUrls: z.array(https), independentReviewStatus: z.enum(['relevant_sections_checked', 'pending']),
  independentReviewDate: date.nullable(), independentReference: text.optional(), independentUrl: https.optional(),
})
const sourceBundle = z.strictObject({
  schemaVersion: z.literal('2.0.0'), project: text, verificationCutoffDate: date, catalogStatus: text,
  sources: z.array(source), verificationNote: text,
})
const procedureBundle = z.strictObject({
  schemaVersion: z.literal('2.0.0'), project: text, verificationCutoffDate: date, catalogStatus: text,
  procedures: z.array(procedure), allowedDocumentCategories: z.array(category),
  calendarPolicy: hints.omit({ suggestedReminderType: true }).extend({ note: text }), publicationPolicy: text,
})
const publicProcedure = procedure.omit({ verificationStatus: true }).extend({ publicationStatus: z.literal('ready') })
const publicSource = source.pick({
  id: true, title: true, issuingEntity: true, verifiedUrls: true, independentReviewStatus: true,
  independentReviewDate: true, independentReference: true, independentUrl: true,
})
export const publicCatalog = z.strictObject({
  schemaVersion: z.literal('2.0.0'), reviewDate: date, procedures: z.array(publicProcedure), sources: z.array(publicSource),
})
export type PublicCatalog = z.infer<typeof publicCatalog>

export function compileGuidance(rawProcedures: unknown, rawSources: unknown): PublicCatalog {
  const input = procedureBundle.parse(rawProcedures)
  const references = sourceBundle.parse(rawSources)
  if (input.verificationCutoffDate !== references.verificationCutoffDate) throw new Error('Los cortes de consulta no coinciden.')
  if (input.allowedDocumentCategories.length !== categories.length ||
      !categories.every(item => input.allowedDocumentCategories.includes(item))) throw new Error('Categorías documentales inválidas.')
  for (const items of [input.procedures, references.sources]) {
    if (new Set(items.map(item => item.id)).size !== items.length) throw new Error('Identificadores duplicados.')
  }
  const available = new Set(references.sources.map(item => item.id))
  for (const item of input.procedures) {
    if (new Set(item.sourceReferences).size !== item.sourceReferences.length ||
        item.sourceReferences.some(reference => !available.has(reference))) throw new Error('Referencias inválidas en ' + item.id)
  }
  const procedures = input.procedures.filter(item => item.publicationStatus === 'ready').map(item =>
    publicProcedure.parse(Object.fromEntries(Object.entries(item).filter(([key]) => key !== 'verificationStatus'))))
  const related = new Set(procedures.flatMap(item => item.sourceReferences))
  const sources = references.sources.filter(item => related.has(item.id)).map(item =>
    publicSource.strip().parse(item))
  return publicCatalog.parse({ schemaVersion: '2.0.0', reviewDate: input.verificationCutoffDate, procedures, sources })
}
