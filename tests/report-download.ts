import { expect, type Page } from '@playwright/test'

export async function downloadPreparedReport(page: Page, label: 'Exportar PDF' | 'Exportar Excel') {
  await page.getByRole('button', { name: label, exact: true }).click()
  await expect(page.getByText(/^Archivo listo:/)).toBeVisible()
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: 'Descargar archivo', exact: true }).click(),
  ])
  return download
}
