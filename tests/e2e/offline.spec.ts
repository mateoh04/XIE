import { test, expect, type Page } from '@playwright/test'
import { readdir, readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { pdfContent } from '../pdf-content'
import { downloadPreparedReport } from '../report-download'

test('mantiene navegación y formularios accesibles desde 320 px hasta escritorio', async ({ page }, testInfo) => {
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Navegación principal' })
  const withinViewport = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  for (const width of [320, 375, 390, 430, 768, 1280]) {
    await page.setViewportSize({ width, height: 860 })
    await nav.getByRole('link', { name: 'Inicio', exact: true }).click()
    await expect(nav.getByRole('link', { name: 'Inicio', exact: true })).toHaveAttribute('aria-current', 'page')
    expect(await withinViewport(), `Inicio a ${width}px`).toBe(true)
    expect(await nav.evaluate(element => getComputedStyle(element.parentElement!).position)).toBe(width < 860 ? 'fixed' : 'sticky')
    const box = await nav.getByRole('link', { name: 'Inicio', exact: true }).boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(44)
    if (width === 390 || width === 1280) await page.screenshot({ path: testInfo.outputPath(`inicio-${width}.png`) })
    await page.getByRole('link', { name: 'Nuevo registro', exact: true }).click()
    const date = page.getByLabel('Fecha de operación')
    const time = page.getByLabel('Hora de operación')
    await expect(date).toBeVisible()
    await time.focus()
    await expect(time).toBeFocused()
    expect(await withinViewport(), `Registro a ${width}px`).toBe(true)
    if (width === 390) await page.screenshot({ path: testInfo.outputPath('nuevo-registro-390.png') })
    for (const name of ['Historial', 'Informes', 'Documentos', 'Obligaciones', 'Orientación', 'Ajustes']) {
      if (width < 860 && ['Ajustes', 'Documentos', 'Obligaciones', 'Orientación'].includes(name)) await nav.getByRole('link', { name: 'Más' }).click()
      await page.getByRole('link', { name, exact: true }).click()
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
      expect(await withinViewport(), `${name} a ${width}px`).toBe(true)
      if (width === 390) await page.screenshot({ path: testInfo.outputPath(`${name.toLowerCase()}-390.png`) })
    }
  }
})

test('consulta la configuración de demostración después de recargar sin conexión', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  if (await page.getByRole('link', { name: 'Más', exact: true }).isVisible()) await page.getByRole('link', { name: 'Más', exact: true }).click()
  await page.getByRole('link', { name: 'Ajustes', exact: true }).click()
  await context.setOffline(true)
  await page.reload()
  const configuration = page.getByRole('region', { name: 'Configuración de PTAP' })
  await expect(configuration.getByText('Catálogo de demostración.')).toBeVisible()
  await expect(configuration.getByText('Caudal', { exact: true })).toBeVisible()
  await expect(configuration.getByText('La edición está deshabilitada.')).toBeVisible()
})

test('consulta y filtra documentos ficticios sin conexión', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  await page.getByRole('link', { name: 'Consultar documentos' }).click()
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('searchbox', { name: 'Buscar documentos' }).fill('ejemplo-filtros')
  await expect(page.getByRole('link', { name: /limpieza de filtros/ })).toHaveCount(1)
  await page.getByRole('combobox', { name: 'Categoría', exact: true }).selectOption('informes')
  await expect(page.getByText('No hay documentos para estos filtros.')).toBeVisible()
  await page.getByRole('combobox', { name: 'Categoría', exact: true }).selectOption('interna')
  await page.getByRole('combobox', { name: 'Disponibilidad', exact: true }).selectOption('offline')
  await page.getByRole('link', { name: /limpieza de filtros/ }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Descargar archivo', exact: true }).click()
  expect((await download).suggestedFilename()).toBe('ejemplo-filtros.png')
})

test('navega y consulta la agenda ficticia sin conexión tras recargar', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  await page.getByRole('link', { name: 'Consultar calendario' }).click()
  await context.setOffline(true)
  await page.reload()
  const month = page.locator('.calendar-header h2')
  const original = await month.textContent()
  await page.getByRole('button', { name: 'Mes siguiente' }).click()
  await expect(month).not.toHaveText(original!)
  await page.getByRole('button', { name: 'Mes anterior' }).click()
  await expect(month).toHaveText(original!)
  await page.getByRole('button', { name: 'Hoy', exact: true }).click()
  await expect(page.getByText('Organizar el archivo de demostración', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Origen', exact: true }).selectOption('document')
  await expect(page.getByText('No hay eventos para estas fechas y filtros.')).toBeVisible()
})

test('consulta orientación offline, conserva el catálogo completo tras el diagnóstico y enlaza Documentos', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  await page.getByRole('link', { name: 'Consultar guías' }).click()
  await page.getByRole('button', { name: 'Diagnóstico orientativo' }).click()
  await page.getByRole('combobox', { name: /modalidad de prestación/ }).selectOption('unknown')
  await expect(page.getByRole('status').filter({ hasText: '11 resultados' })).toBeVisible()
  await page.getByRole('button', { name: 'Reiniciar respuestas' }).click()
  await expect(page.getByRole('combobox', { name: /modalidad de prestación/ })).toHaveValue('')
  await page.getByRole('searchbox', { name: 'Buscar guías' }).fill('concesion')
  await page.getByRole('combobox', { name: 'Categoría', exact: true }).selectOption('distrital')
  await expect(page.getByText('0 resultados')).toBeVisible()
  await page.getByRole('combobox', { name: 'Categoría', exact: true }).selectOption('ambiental')
  await expect(page.getByText('2 resultados')).toBeVisible()
  await page.getByRole('link', { name: /excepción de concesión/ }).click()
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Consultar excepción de concesión por caudal bajo' })).toBeVisible()
  await expect(page.getByText('La creación de actividades requiere conexión.')).toBeVisible()
  const step = page.getByRole('checkbox').first()
  await page.setViewportSize({ width: 320, height: 720 })
  const firstRow = step.locator('..')
  const [box, number, copy] = await Promise.all([
    step.boundingBox(), firstRow.locator('span').first().boundingBox(), firstRow.locator('span').last().boundingBox(),
  ])
  expect(box!.x + box!.width).toBeLessThan(number!.x)
  expect(number!.x + number!.width).toBeLessThan(copy!.x)
  expect(copy!.height).toBeGreaterThan(25)
  expect(Math.abs(copy!.y - box!.y)).toBeLessThan(6)
  await expect(page.getByRole('status').filter({ hasText: /^0 de \d+ pasos marcados$/ })).toBeVisible()
  await step.check()
  await expect(page.getByRole('status').filter({ hasText: /^1 de \d+ pasos marcados$/ })).toBeVisible()
  await page.reload()
  await expect(step).not.toBeChecked()
  await expect(page.getByRole('status').filter({ hasText: /^0 de \d+ pasos marcados$/ })).toBeVisible()
  await page.getByRole('link', { name: 'Ver en Documentos' }).click()
  await expect(page.getByRole('combobox', { name: 'Categoría', exact: true })).toHaveValue('ambiental')
})

test('consulta Ayuda desde Inicio, navegación y Acceso, y recarga el tema sin conexión', async ({ page, context, isMobile }) => {
  await page.goto('/')
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  await page.getByRole('link', { name: 'Consultar Ayuda' }).click()
  await expect(page.getByRole('heading', { name: 'Ayuda', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Inicio', exact: true }).click()
  const navigation = page.getByRole('navigation', { name: 'Navegación principal' })
  await expect(navigation.getByRole('link', { name: 'Inicio', exact: true })).toHaveAttribute('aria-current', 'page')
  if (isMobile) {
    await navigation.getByRole('link', { name: 'Más', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Más', exact: true })).toBeVisible()
  }
  await page.getByRole('link', { name: 'Ayuda', exact: true }).click()
  await page.getByRole('link', { name: 'Acceso de organizaciones' }).click()
  await page.getByRole('link', { name: 'Ayuda', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Buscar en Ayuda' }).fill('SAFARI instalacion')
  await expect(page.getByText('1 tema', { exact: true })).toBeVisible()
  await page.getByRole('link', { name: /^Instalación/ }).click()
  await expect(page.getByRole('heading', { name: 'Safari en iPhone' })).toBeVisible()
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Instalación', exact: true })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('link', { name: 'Volver a Ayuda' }).click()
  await expect(page.getByRole('searchbox')).toBeVisible()
})

test('distingue los eventos de hoy y permite volver al mes y cerrar el detalle', async ({ page }) => {
  await page.goto('/obligaciones')
  await expect(page.locator('dt').filter({ hasText: /^Vence hoy$/ }).locator('..').locator('dd')).toHaveText('1')
  const today = page.getByRole('button', { name: 'Hoy', exact: true })
  const month = page.getByRole('button', { name: 'Ver todo el mes', exact: true })
  await today.click()
  await expect(today).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.calendar-state')).toHaveText('Vence hoy')
  await page.getByRole('button', { name: 'Ver detalle' }).click()
  await page.getByRole('button', { name: 'Ocultar detalle' }).click()
  await expect(page.getByRole('button', { name: 'Ver detalle' })).toHaveAttribute('aria-expanded', 'false')
  await month.click()
  await expect(month).toHaveAttribute('aria-pressed', 'true')
})

test('conserva un borrador sin presentar la lectura bajo una unidad nueva', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Nuevo registro', exact: true }).click()
  await page.getByLabel('Caudal (L/s)', { exact: true }).fill('2,7')
  await expect(page.getByText('Borrador guardado en este dispositivo')).toBeVisible()
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('xie')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('plantParameters', 'readwrite')
      const cursor = tx.objectStore('plantParameters').openCursor()
      cursor.onsuccess = () => {
        const row = cursor.result
        if (!row) return
        if (row.value.unit === 'L/s') row.update({ ...row.value, unit: 'm³/h', version: row.value.version + 1 })
        else row.continue()
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: 'El borrador conserva tus datos' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Guardar registro' })).toBeDisabled()
  await expect(page.getByLabel('Caudal (m³/h)', { exact: true })).toHaveCount(0)
  await expect(page.getByText(/2,7 L\/s/)).toBeVisible()
  await page.getByRole('button', { name: 'Actualizar borrador y archivar el original' }).click()
  await expect(page.getByLabel('Caudal (m³/h)', { exact: true })).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Guardar registro' })).toBeEnabled()
  expect(await page.evaluate(() => new Promise<string[]>((resolve, reject) => {
    const open = indexedDB.open('xie')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const query = db.transaction('drafts').objectStore('drafts').getAll()
      query.onerror = () => { db.close(); reject(query.error) }
      query.onsuccess = () => {
        const drafts = query.result as { input: { readings: Record<string, { value: string }> } }[]
        db.close()
        resolve(drafts.flatMap(draft => Object.values(draft.input.readings).map(reading => reading.value)))
      }
    }
  }))).toContain('2,7')
})

async function demoCounts(page: Page) {
  return page.evaluate(async () => {
    const open = indexedDB.open('xie')
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      const names = ['operationLogs', 'measurements', 'logRevisions', 'outbox']
      const tx = db.transaction(names)
      return await Promise.all(names.map(name => new Promise<number>((resolve, reject) => {
        const request = tx.objectStore(name).count()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })))
    } finally { db.close() }
  })
}

test('exporta PDF y Excel desde el primer acceso offline y tras recargar', async ({ page, context }, testInfo) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true }))
  await page.goto('/')
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  const counts = await demoCounts(page)
  await context.setOffline(true)
  await page.getByRole('link', { name: 'Informes', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Informes', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Últimos 7 días', exact: true }).click()
  const pdfButton = page.getByRole('button', { name: 'Exportar PDF', exact: true })
  await expect(pdfButton).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const cached = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async name =>
    (await (await caches.open(name)).keys()).map(request => new URL(request.url).pathname)))).flat())
  for (const name of ['export.worker', 'export-pdf', 'export-excel']) expect(cached.some(url => url.includes(name))).toBe(true)
  const pdf = await downloadPreparedReport(page, 'Exportar PDF')
  expect(pdf.suggestedFilename()).toMatch(/_DEMO\.pdf$/)
  const pdfPath = testInfo.outputPath('XIE_informe_resumido.pdf')
  await pdf.saveAs(pdfPath)
  const pdfBytes = await readFile(pdfPath)
  expect(pdfBytes.toString('latin1')).toMatch(/^%PDF-[\s\S]*%%EOF/)
  expect(pdfContent(pdfBytes)).toContain('Caudal')

  expect(pdfContent(pdfBytes)).toContain('Informe resumido')
  await expect(page.getByRole('button', { name: 'Compartir archivo', exact: true })).toHaveCount(0)
  await page.getByLabel('Modalidad de PDF', { exact: true }).selectOption('detailed')
  const detailed = await downloadPreparedReport(page, 'Exportar PDF')
  await detailed.saveAs(testInfo.outputPath('XIE_informe_detallado.pdf'))
  expect(pdfContent(await readFile((await detailed.path())!))).toContain('Informe detallado')
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true })
    Object.defineProperty(navigator, 'share', { value: async ({ files }: ShareData) => {
      if (files?.[0]?.type === 'application/pdf') document.body.dataset.sharedFromGesture = String(navigator.userActivation.isActive)
    }, configurable: true })
  })
  await pdfButton.click()
  await page.getByRole('button', { name: 'Compartir archivo', exact: true }).click()
  await expect(page.locator('body')).toHaveAttribute('data-shared-from-gesture', 'true')
  const excel = await downloadPreparedReport(page, 'Exportar Excel')
  expect(excel.suggestedFilename()).toMatch(/_DEMO\.xlsx$/)
  const excelPath = testInfo.outputPath('XIE_informe_demo.xlsx')
  await excel.saveAs(excelPath)
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(excelPath)
  expect(workbook.worksheets.map(sheet => sheet.name)).toEqual(['Resumen', 'Registros', 'Mediciones', 'Estadísticas', 'Bitácora consolidada'])
  expect(workbook.getWorksheet('Mediciones')!.getCell('E2').type).toBe(ExcelJS.ValueType.Number)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.screenshot({ path: testInfo.outputPath('XIE_informes_offline.png'), fullPage: true })

  await page.reload()
  await expect(page.getByRole('heading', { name: 'Informes', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Últimos 7 días', exact: true }).click()
  const second = await downloadPreparedReport(page, 'Exportar Excel')
  const reopened = new ExcelJS.Workbook()
  await reopened.xlsx.readFile((await second.path())!)
  expect(reopened.getWorksheet('Registros')!.rowCount).toBe(workbook.getWorksheet('Registros')!.rowCount)
  expect(await demoCounts(page)).toEqual(counts)
})

test('sirve las rutas profundas y los artefactos instalables del build', async ({ page, request, browser, baseURL }) => {
  const assets = await readdir('dist/assets')
  const scripts = (await Promise.all(assets.filter(file => file.endsWith('.js')).map(file => readFile('dist/assets/' + file, 'utf8')))).join('\n')
  const research = JSON.parse(await readFile('docs/research/task-009/procedures.json', 'utf8')) as {
    procedures: { id: string; publicationStatus: string }[]
  }
  for (const draft of research.procedures.filter(item => item.publicationStatus === 'draft')) {
    expect(scripts.includes(draft.id), draft.id).toBe(false)
  }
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
  const hosting = JSON.parse(await readFile('vercel.json', 'utf8')) as {
    rewrites: { source: string; destination: string }[]
    headers: { source: string; headers: { key: string; value: string }[] }[]
  }
  const sections = hosting.headers.find(rule => rule.source.startsWith('/:section('))
  const sectionNames = sections?.source.match(/\(([^)]+)\)/)?.[1].split('|')
  expect(sectionNames).toEqual(expect.arrayContaining(['documentos', 'mas', 'obligaciones', 'orientacion', 'ayuda']))
  expect(sections?.headers).toContainEqual({ key: 'Cache-Control', value: 'no-cache' })
  const noWorker = await browser.newContext({ baseURL, serviceWorkers: 'block' })
  try {
    for (const [url, source, heading] of [
      ['/documentos', '/documentos', 'Documentos'],
      ['/documentos/filtros', '/documentos/:id', 'Ejemplo de limpieza de filtros'],
      ['/mas', '/mas', 'Más'],
      ['/obligaciones', '/obligaciones', 'Obligaciones'],
      ['/orientacion', '/orientacion', 'Orientación'],
      ['/orientacion/proc-pqr-atencion', '/orientacion/:id', 'Organizar peticiones, quejas y recursos'],
      ['/ayuda', '/ayuda/:path*', 'Ayuda'],
      ['/ayuda/instalacion', '/ayuda/:path*', 'Instalación'],
    ]) {
      expect(hosting.rewrites).toContainEqual({ source, destination: '/index.html' })
      const entry = await noWorker.newPage()
      expect((await entry.goto(url))?.status()).toBe(200)
      await expect(entry.getByRole('heading', { name: heading, exact: true })).toBeVisible()
      expect(await entry.evaluate(() => navigator.serviceWorker.controller)).toBeNull()
      await entry.close()
    }
  } finally { await noWorker.close() }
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

  if (await page.getByRole('link', { name: 'Más', exact: true }).isVisible()) await page.getByRole('link', { name: 'Más', exact: true }).click()
  await page.getByRole('link', { name: 'Ajustes', exact: true }).click()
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
