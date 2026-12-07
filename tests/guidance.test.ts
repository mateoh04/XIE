import { expect, test } from 'vitest'
import procedures from '../docs/research/task-009/procedures.json'
import sources from '../docs/research/task-009/sources.json'
import { compileGuidance, publicCatalog } from '../src/features/guidance/catalog-schema'
import { findProcedure, guidance, searchGuidance, suggestGuidance } from '../src/features/guidance/catalog'

test('publica las once fichas ready y usa solo referencias relacionadas y estados independientes', () => {
  expect(procedures.procedures).toHaveLength(22)
  expect(sources.sources).toHaveLength(22)
  expect(publicCatalog.parse(guidance)).toEqual(compileGuidance(procedures, sources))
  expect(guidance.procedures.map(item => item.id)).toEqual(
    procedures.procedures.filter(item => item.publicationStatus === 'ready').map(item => item.id),
  )
  expect(guidance.procedures).toHaveLength(11)
  expect(new Set(guidance.sources.map(item => item.id))).toEqual(new Set(guidance.procedures.flatMap(item => item.sourceReferences)))
  expect(guidance.sources.every(item => !('legalValidityStatus' in item) && !('consultationLevel' in item))).toBe(true)
})

test('rechaza referencias ausentes, categorías inválidas, duplicados y borradores públicos', () => {
  const changed = structuredClone(procedures)
  changed.procedures[0].sourceReferences = ['src-ausente']
  expect(() => compileGuidance(changed, sources)).toThrow(/Referencias inválidas/)
  changed.procedures[0] = structuredClone(procedures.procedures[0])
  changed.procedures[0].xieIntegration.documentCategory = 'ajena'
  expect(() => compileGuidance(changed, sources)).toThrow()
  expect(() => compileGuidance({ ...procedures, procedures: [...procedures.procedures, procedures.procedures[0]] }, sources))
    .toThrow(/duplicados/)
  const rawDraft = procedures.procedures.find(item => item.publicationStatus === 'draft')!
  const draft = Object.fromEntries(Object.entries(rawDraft).filter(([key]) => key !== 'verificationStatus'))
  expect(publicCatalog.safeParse({ ...guidance, procedures: [...guidance.procedures, draft] }).success).toBe(false)
  expect(findProcedure(rawDraft.id)).toBeUndefined()
})

test('busca sin tildes en contenido publicado y sugiere temas con respuestas desconocidas', () => {
  expect(searchGuidance('CONCESION', 'ambiental')).toEqual(searchGuidance('concesión', 'ambiental'))
  expect(searchGuidance('CONCESION', 'ambiental')).toHaveLength(2)
  expect(searchGuidance('', 'distrital')).toEqual([])
  expect(searchGuidance('término que no existe', '')).toEqual([])
  expect(suggestGuidance({})).toEqual([])
  expect(suggestGuidance({ regime: 'unknown', rups: 'unknown' }).map(item => item.id)).toEqual([
    'proc-clasificacion-alternativa-gestion', 'proc-rups-inscripcion-actualizacion',
  ])
  expect(searchGuidance('', '')).toHaveLength(11)
})
