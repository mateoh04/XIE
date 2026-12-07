import generated from './catalog.json'
import type { PublicCatalog } from './catalog-schema'

export const guidance = generated as PublicCatalog
export type Procedure = PublicCatalog['procedures'][number]
export const findProcedure = (id: string | null | undefined) => guidance.procedures.find(item => item.id === id)

const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('es-CO')
export function searchGuidance(query: string, category: string) {
  const terms = normalize(query).trim().split(/\s+/).filter(Boolean)
  return guidance.procedures.filter(item => {
    if (category && category !== item.xieIntegration.documentCategory) return false
    const indexed = normalize([item.name, item.simpleExplanation, item.competentEntity, ...item.requirements,
      ...item.steps, ...item.applicabilityConditions, ...item.xieIntegration.suggestedArtifacts].join(' '))
    return terms.every(term => indexed.includes(term))
  })
}

const modality = 'proc-clasificacion-alternativa-gestion'
const environmental = ['proc-rurh-caudal-menor-1lps', 'proc-concesion-aguas-diferencial-1-a-4lps']
export const diagnosticQuestions = [
  { id: 'legal', label: '¿La organización tiene personería jurídica?', when: ['no', 'unknown'], topics: [modality, 'proc-estatutos-sistema-aprovisionamiento'] },
  { id: 'regime', label: '¿Conocen su modalidad de prestación o aprovisionamiento?', when: ['no', 'unknown'], topics: [modality] },
  { id: 'rups', label: '¿La organización está inscrita en el RUPS?', when: ['yes', 'no', 'unknown'], topics: ['proc-rups-inscripcion-actualizacion'] },
  { id: 'permit', label: '¿Cuentan con concesión vigente?', when: ['no', 'unknown'], topics: environmental },
  { id: 'authority', label: '¿Conocen su autoridad ambiental?', when: ['no', 'unknown'], topics: environmental },
  { id: 'protected', label: '¿La captación se encuentra en un área protegida?', when: ['yes', 'unknown'], topics: environmental },
  { id: 'plant', label: '¿El sistema cuenta con PTAP?', when: ['yes', 'unknown'], topics: ['proc-registro-control-calidad-rural', 'proc-vigilancia-control-calidad-rural'] },
  { id: 'programs', label: '¿Tienen acceso a subsidios o programas institucionales?', when: ['yes', 'no', 'unknown'], topics: [modality, 'proc-plan-gestion-cumplimiento-diferencial'] },
] as const
export type DiagnosticAnswers = Partial<Record<typeof diagnosticQuestions[number]['id'], 'yes' | 'no' | 'unknown'>>
export function suggestGuidance(answers: DiagnosticAnswers) {
  const topics = new Set<string>()
  for (const { id, when, topics: ids } of diagnosticQuestions) {
    if (when.some(answer => answer === answers[id])) ids.forEach(topic => topics.add(topic))
  }
  return guidance.procedures.filter(item => topics.has(item.id))
}
