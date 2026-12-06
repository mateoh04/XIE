import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useLiveQuery } from 'dexie-react-hooks'
import { afterEach, expect, test, vi } from 'vitest'
import { DocumentForm } from '../src/features/DocumentsPage'
import type { DocumentEntry } from '../src/domain/documents'

vi.mock('dexie-react-hooks', () => ({ useLiveQuery: vi.fn() }))
vi.mock('../src/app/WorkspaceContext', () => ({ useWorkspace: () => ({ database: {} }) }))
vi.mock('../src/app/Status', () => ({ useStatus: () => ({ online: true }) }))

const aqueduct = '10000000-0000-4000-8000-000000000001'
const plant = '10000000-0000-4000-8000-000000000002'
const otherAqueduct = '20000000-0000-4000-8000-000000000001'
const catalog = {
  aqueducts: [{ id: aqueduct, name: 'Acueducto ficticio' }, { id: otherAqueduct, name: 'Acueducto alterno' }],
  plants: [{ id: plant, aqueductId: aqueduct, name: 'PTAP ficticia' }],
}
const item: DocumentEntry = {
  id: '10000000-0000-4000-8000-000000000003', organizationId: '10000000-0000-4000-8000-000000000004',
  createdBy: '10000000-0000-4000-8000-000000000005', createdAt: '2026-12-06T17:55:30Z', updatedAt: '2026-12-06T17:55:30Z',
  title: 'Documento ficticio', description: '', name: 'ficticio.pdf', mime: 'application/pdf', size: 10, sha256: 'a'.repeat(64),
  category: 'interna', aqueductId: aqueduct, plantId: plant, documentDate: '2026-12-06', expiresOn: null, archived: false, version: 1,
}
const live = vi.mocked(useLiveQuery)
const select = (name: string) => screen.getByRole<HTMLSelectElement>('combobox', { name })
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Guardar documento' }))
afterEach(() => { cleanup(); live.mockReset() })

test('conserva la planta al editar el título con un catálogo que llega después del montaje', () => {
  live.mockReturnValue(undefined)
  const submit = vi.fn()
  const form = <DocumentForm item={item} submit={submit} cancel={vi.fn()} busy={false} />
  const view = render(form)
  expect(select('Planta').value).toBe(plant)
  expect((screen.getByRole('button', { name: 'Guardar documento' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.submit(screen.getByRole('form', { name: 'Editar metadatos' }))
  expect(submit).not.toHaveBeenCalled()
  live.mockReturnValue(catalog)
  view.rerender(<DocumentForm {...form.props} />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Título' }), { target: { value: 'Título corregido' } })
  save()
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({
    title: 'Título corregido', aqueductId: aqueduct, plantId: plant, documentDate: item.documentDate,
  }), undefined)
})

test.each([false, true])('preserva los vínculos al cambiar el estado archivado desde %s', archived => {
  live.mockReturnValue(catalog)
  const submit = vi.fn()
  render(<DocumentForm item={{ ...item, archived }} submit={submit} cancel={vi.fn()} busy={false} />)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Archivado' }))
  save()
  expect(submit).toHaveBeenCalledWith(expect.objectContaining({ archived: !archived, aqueductId: aqueduct, plantId: plant }), undefined)
})

test('cambiar el acueducto limpia la planta incompatible y quitar la planta conserva el acueducto', () => {
  live.mockReturnValue(catalog)
  const submit = vi.fn()
  render(<DocumentForm item={item} submit={submit} cancel={vi.fn()} busy={false} />)
  fireEvent.change(select('Planta'), { target: { value: '' } })
  save()
  expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ aqueductId: aqueduct, plantId: null }), undefined)
  fireEvent.change(select('Planta'), { target: { value: plant } })
  fireEvent.change(select('Acueducto'), { target: { value: otherAqueduct } })
  expect(select('Planta').value).toBe('')
  save()
  expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ aqueductId: otherAqueduct, plantId: null }), undefined)
  fireEvent.change(select('Acueducto'), { target: { value: '' } })
  save()
  expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ aqueductId: null, plantId: null }), undefined)
})

test('muestra los vínculos históricos ausentes y los conserva hasta que el usuario los cambia', () => {
  live.mockReturnValue({ aqueducts: [], plants: [] })
  const submit = vi.fn()
  render(<DocumentForm item={item} submit={submit} cancel={vi.fn()} busy={false} />)
  expect(select('Acueducto').selectedOptions[0].text).toBe('Acueducto histórico')
  expect(select('Planta').selectedOptions[0].text).toBe('Planta histórica')
  save()
  expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ aqueductId: aqueduct, plantId: plant }), undefined)
  fireEvent.change(select('Acueducto'), { target: { value: '' } })
  save()
  expect(submit).toHaveBeenLastCalledWith(expect.objectContaining({ aqueductId: null, plantId: null }), undefined)
})
