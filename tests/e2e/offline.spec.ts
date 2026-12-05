import { test, expect, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import { once } from 'node:events'

test('sirve las rutas profundas y los artefactos instalables del build', async ({ page, request }) => {
  const manifest = await request.get('/manifest.webmanifest')
  expect(manifest.ok()).toBe(true)
  expect(await manifest.json()).toMatchObject({ name: 'XIE', display: 'standalone', start_url: '/' })
  for (const icon of ['/icons/xie-192.png', '/icons/xie-512.png']) {
    const response = await request.get(icon)
    expect(response.status()).toBe(200)
    expect(response.headers()['content-type']).toContain('image/png')
  }
  const worker = await request.get('/sw.js')
  expect(worker.status()).toBe(200)
  expect(worker.headers()['content-type']).toMatch(/javascript/)
  expect(await worker.text()).toContain('SKIP_WAITING')
  await page.goto('/acceso/registro/registro-ficticio/conflicto')
  await expect(page.getByRole('heading', { name: 'Acceso de organizaciones', exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Acceso de organizaciones', exact: true })).toBeVisible()
  await page.goto('/historial')
  await expect(page.getByRole('heading', { name: 'Historial', exact: true })).toBeVisible()
})

test('una actualización del service worker espera confirmación y conserva el borrador', async ({ page, baseURL }) => {
  let nextWorker = false
  const server = createServer(async (request, response) => {
    try {
      const path = request.url ?? '/'
      const upstream = await fetch(baseURL + path)
      const body = Buffer.from(await upstream.arrayBuffer())
      response.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
        'Cache-Control': 'no-cache',
      })
      response.end(nextWorker && path === '/sw.js' ? Buffer.concat([body, Buffer.from('\n// revisión ficticia')]) : body)
    } catch {
      response.writeHead(502).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No se pudo iniciar el servidor de actualización.')
    await page.goto('http://127.0.0.1:' + address.port)
    await expect(page.getByText('El navegador indica conexión. Lista para usar sin conexión.', { exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Nuevo registro', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Nuevo registro', exact: true })).toBeVisible()
    const responsible = page.getByLabel('Responsable', { exact: true })
    await responsible.fill('Borrador de prueba')
    await expect(page.getByText('Borrador guardado en este dispositivo', { exact: true })).toBeVisible()
    nextWorker = true
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update() })
    const update = page.getByRole('button', { name: 'Actualizar aplicación', exact: true })
    await expect(update).toBeVisible()
    page.once('dialog', dialog => dialog.dismiss())
    await update.click()
    await expect(responsible).toHaveValue('Borrador de prueba')
    page.once('dialog', dialog => dialog.accept())
    await Promise.all([page.waitForEvent('framenavigated'), update.click()])
    await expect(page.getByText('Borrador recuperado', { exact: true })).toBeVisible()
    await expect(responsible).toHaveValue('Borrador de prueba')
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
})

async function create(page: Page, person: string, flow: string) {
  await page.getByRole('link', { name: 'Nuevo registro' }).click()
  await page.getByLabel('Responsable').fill(person)
  await page.getByLabel('Caudal (L/s)').fill(flow)
  await page.getByRole('button', { name: 'Guardar registro' }).click()
  await expect(page.getByText('Guardado en este dispositivo', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/registro\/[a-f0-9-]{36}\?planta=/)
}

test('persiste registros, revisiones y operaciones sin conexión', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await create(page, 'Operador ficticio en línea', '1,25')
  const onlineRecord = page.url()
  await page.getByRole('link', { name: 'Volver al historial' }).click()
  const historyRecord = page.getByRole('link', { name: /Operador ficticio en línea/ })
  await expect(page.getByRole('heading', { name: 'Historial', exact: true })).toBeVisible()
  await expect(historyRecord).toBeVisible()

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('Sin conexión', { exact: true })).toBeVisible()
  await expect(historyRecord).toBeVisible()
  await create(page, 'Operador ficticio sin red', '0')
  const offlineRecord = page.url()
  await expect(page.getByText('0 L/s').filter({ visible: true })).toBeVisible()

  await page.goto(onlineRecord)
  await page.getByRole('link', { name: 'Corregir registro' }).click()
  await page.getByLabel('Caudal (L/s)').fill('2,75')
  await page.getByLabel('Motivo de la corrección').fill('Lectura revisada sin conexión')
  await page.getByRole('button', { name: 'Guardar corrección' }).click()
  await expect(page.getByText('2,75 L/s').filter({ visible: true })).toBeVisible()
  await page.getByText('Versión 1 · Creación del registro').click()
  await expect(page.getByText('1,25 L/s')).toBeVisible()
  await page.reload()
  await expect(page.getByText('2,75 L/s').filter({ visible: true })).toBeVisible()
  await page.getByText('Versión 1 · Creación del registro').click()
  await expect(page.getByText('1,25 L/s')).toBeVisible()
  await page.goto(offlineRecord)
  await expect(page.getByText('0 L/s').filter({ visible: true })).toBeVisible()

  await page.getByRole('link', { name: 'Ajustes' }).click()
  await expect(page.getByRole('link', { name: /Pendiente de sincronización/ })).toHaveCount(3)
})

test('recupera un borrador tras recargar sin crear un registro', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  await page.getByRole('link', { name: 'Nuevo registro' }).click()
  await page.getByLabel('Observaciones generales').fill('Borrador ficticio sin guardar')
  await expect(page.getByText('Borrador guardado en este dispositivo')).toBeVisible()
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByLabel('Observaciones generales')).toHaveValue('Borrador ficticio sin guardar')
  await page.getByRole('link', { name: 'Historial', exact: true }).click()
  await page.getByLabel('Buscar por responsable o notas').fill('Borrador ficticio')
  await expect(page.getByText('No hay registros que coincidan con los filtros.')).toBeVisible()
})

test('el acceso de organizaciones conserva la bitácora de demostración', async ({ page }) => {
  await page.goto('/')
  await create(page, 'Operador ficticio de demostración', '1')
  const record = page.url()
  await page.getByRole('link', { name: 'Acceso de organizaciones' }).click()
  await expect(page.getByRole('heading', { name: 'Acceso de organizaciones' })).toBeVisible()
  await page.getByRole('link', { name: 'Volver a la demostración' }).click()
  await expect(page.getByText('Modo demostración', { exact: true })).toBeVisible()
  await page.goto(record)
  await expect(page.getByText('Operador ficticio de demostración', { exact: true }).filter({ visible: true })).toBeVisible()
})
