import { expect, test } from 'vitest'
import { bogotaDay, calendarDays, documentDeadlines, shiftMonth, temporalState } from '../src/domain/obligations'
import type { DocumentEntry } from '../src/domain/documents'

test('clasifica fechas civiles respecto a la medianoche de Bogotá', () => {
  const today = bogotaDay(new Date('2026-12-07T04:59:59Z'))
  expect(today).toBe('2026-12-06')
  expect(bogotaDay(new Date('2026-12-07T05:00:00Z'))).toBe('2026-12-07')
  expect(['2026-12-05','2026-12-06','2026-12-07','2026-12-13','2026-12-14']
    .map(date => temporalState(date, 'pending', today))).toEqual(['overdue','today','soon','soon','future'])
  expect(temporalState('2026-12-01', 'completed', today)).toBe('completed')
})

test('navega meses y años con semanas que empiezan en lunes y admite el 29 de febrero', () => {
  expect(shiftMonth('2026-12', 1)).toBe('2027-01')
  expect(shiftMonth('2027-01', -1)).toBe('2026-12')
  expect(calendarDays('2024-02').slice(0, 4)).toEqual([null,null,null,'2024-02-01'])
  expect(calendarDays('2024-02').at(-1)).toBe('2024-02-29')
  expect(calendarDays('2026-02').at(-1)).toBe('2026-02-28')
})

test('deriva el vencimiento único del documento y refleja cambios de fecha y archivado', () => {
  const document = { id: '1', expiresOn: '2026-12-31', title: 'Ficha', category: 'interna',
    aqueductId: null, plantId: null, archived: false } as DocumentEntry
  expect(documentDeadlines([document])).toEqual([expect.objectContaining({ id: '1', date: '2026-12-31' })])
  expect(documentDeadlines([{ ...document, expiresOn: '2027-01-15' }])).toEqual([
    expect.objectContaining({ id: '1', date: '2027-01-15' }),
  ])
  expect(documentDeadlines([{ ...document, archived: true }, { ...document, expiresOn: null }])).toEqual([])
})
