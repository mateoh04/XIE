import { createClient } from '@supabase/supabase-js'
import { expect, test, type Page } from '@playwright/test'

test.use({ trace: 'off', screenshot: 'off', video: 'off', actionTimeout: 15000, navigationTimeout: 15000 })

async function collectStorageDiagnostics(page: Page) {
  await page.addInitScript(() => {
    const events: Record<string, unknown>[] = []
    Object.defineProperty(window, 'xieStorageDiagnostics', { value: events })
    window.addEventListener('xie:storage-diagnostic', event => {
      const { kind, stage, name, code, cause, ticket, queued, persisted, issues } = (event as CustomEvent).detail
      events.push({ kind, stage, name, code, cause, ticket, queued, persisted, issues })
      if (events.length > 32) events.shift()
    })
  })
}

async function provision(page: Page, suffix: 'C' | 'D', passphrase: string) {
  await page.goto('/acceso')
  await page.getByLabel('Correo electrónico').fill(process.env['XIE_TEST_EMAIL_' + suffix]!)
  await page.getByLabel('Contraseña').fill(process.env['XIE_TEST_PASSWORD_' + suffix]!)
  await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click()
  await page.getByRole('button', { name: 'Habilitar acceso sin conexión' }).click()
  await page.getByLabel('Frase de acceso local').fill(passphrase)
  await page.getByLabel('Confirmar frase local').fill(passphrase)
  await page.getByRole('button', { name: 'Crear espacio protegido' }).click()
  await expect(page.getByRole('heading', { name: 'Bitácora PTAP' })).toBeVisible()
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  await page.getByLabel('Planta de tratamiento').selectOption(process.env.XIE_TEST_PLANT_C!)
}

async function create(page: Page, name: string, flow: string) {
  await page.getByRole('link', { name: 'Nuevo registro' }).click()
  await expect(page.getByRole('heading', { name: 'Nuevo registro', exact: true })).toBeVisible()
  const responsible = page.getByLabel('Responsable', { exact: true })
  const measurement = page.getByLabel('Caudal (L/s)', { exact: true })
  await responsible.fill(name)
  await measurement.fill(flow)
  await expect(responsible).toHaveValue(name)
  await expect(measurement).toHaveValue(flow)
  await expect(page.getByText('Borrador guardado en este dispositivo', { exact: true })).toBeVisible({ timeout: 15000 })
  await page.getByRole('button', { name: 'Guardar registro' }).click()
  await expect(page.getByRole('heading', { name: 'Detalle del registro' })).toBeVisible({ timeout: 15000 }).catch(async error => {
    const report = await page.evaluate(() => ({
      displayed: document.querySelector('[data-storage-error]')?.getAttribute('data-storage-error'),
      events: (window as Window & { xieStorageDiagnostics?: unknown[] }).xieStorageDiagnostics?.slice(-24),
    })).catch(() => undefined)
    test.info().annotations.push({ type: 'sync-checkpoint', description: 'guardar registro: ' + JSON.stringify(report) })
    throw error
  })
}

async function edit(page: Page, flow: string, reason: string) {
  await page.getByRole('link', { name: 'Corregir registro', exact: true }).click()
  await page.getByLabel('Caudal (L/s)').fill(flow)
  await page.getByLabel('Motivo de la corrección').fill(reason)
  await page.getByRole('button', { name: 'Guardar corrección' }).click()
  await expect(page.getByRole('heading', { name: 'Detalle del registro' })).toBeVisible()
}

async function record(page: Page, name: string) {
  const plant = page.getByLabel('Planta de tratamiento')
  const expectedPlant = process.env.XIE_TEST_PLANT_C!
  if (await plant.inputValue() !== expectedPlant) await plant.selectOption(expectedPlant)
  await expect(plant).toHaveValue(expectedPlant)
  await page.getByRole('link', { name: 'Historial', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Historial', exact: true })).toBeVisible()
  await page.getByLabel('Buscar por responsable o notas').fill(name)
  await page.getByRole('link', { name: new RegExp(name) }).click()
  await expect(page.getByRole('heading', { name: 'Detalle del registro' })).toBeVisible()
}

async function sync(page: Page) {
  await page.getByRole('button', { name: 'Sincronizar ahora' }).click()
}

test('dos gestores reciben registros reales, recuperan acuses y conservan correcciones en conflicto', async ({ page: a, context, browser, baseURL }, testInfo) => {
  test.skip(process.env.XIE_AUTH_E2E !== '1', 'Requiere Supabase local provisionado')
  test.setTimeout(150_000)
  const other = await browser.newContext({
    baseURL, viewport: testInfo.project.use.viewport, isMobile: testInfo.project.use.isMobile,
    hasTouch: testInfo.project.use.hasTouch, userAgent: testInfo.project.use.userAgent,
  })
  const b = await other.newPage()
  await Promise.all([collectStorageDiagnostics(a), collectStorageDiagnostics(b)])
  const name = 'Operación ficticia ' + crypto.randomUUID()
  const independent = 'Independiente ficticio ' + crypto.randomUUID()
  const passphrase = () => 'Frase de integración ' + crypto.randomUUID()
  const phraseB = passphrase()
  let lost: string | undefined
  let release = false
  const pushes: { operationId: string; targetVersion: number }[] = []
  const milestone = (description: string) => testInfo.annotations.push({ type: 'sync-checkpoint', description })
  try {
    milestone('aprovisionar dos espacios')
    await provision(a, 'C', passphrase())
    await provision(b, 'D', phraseB)
    await context.setOffline(true)
    await create(a, name, '0')
    await edit(a, '1,25', 'Corrección offline inicial')
    milestone('confirmar la escritura cuya respuesta se pierde')
    await a.route('**/rest/v1/rpc/apply_operation_log', async route => {
      const { request } = route.request().postDataJSON()
      pushes.push({ operationId: request.operationId, targetVersion: request.targetVersion })
      if (release) return route.continue()
      if (!lost) {
        const committed = await route.fetch()
        if (committed.ok() && (await committed.json()).status === 'applied') lost = request.operationId
      }
      await route.abort()
    })
    await context.setOffline(false)
    await expect.poll(() => !!lost, { timeout: 25000 }).toBe(true)
    expect(new Set(pushes.map(item => item.targetVersion))).toEqual(new Set([1]))
    await expect(a.getByText('Pendiente de sincronización', { exact: true })).toBeVisible()
    release = true
    await sync(a)
    await expect(a.getByText('Sincronizado', { exact: true })).toBeVisible({ timeout: 25000 })
    expect(pushes.filter(item => item.targetVersion === 1).every(item => item.operationId === lost)).toBe(true)
    expect(pushes.some(item => item.targetVersion === 2)).toBe(true)

    milestone('descargar en el segundo dispositivo')
    await sync(b)
    await record(b, name)
    await expect(b.getByText('1,25 L/s').filter({ visible: true })).toBeVisible()
    await expect(b.getByText('Versión 1 · Creación del registro', { exact: true })).toHaveCount(1)
    await other.setOffline(true)
    await edit(b, '2,5', 'Corrección desde otro dispositivo')
    await other.setOffline(false)
    await sync(b)
    await expect(b.getByText('Sincronizado', { exact: true })).toBeVisible({ timeout: 25000 })
    await sync(a)
    await expect(a.getByText('2,5 L/s').filter({ visible: true })).toBeVisible({ timeout: 25000 })

    milestone('preservar correcciones en conflicto')
    await Promise.all([context.setOffline(true), other.setOffline(true)])
    await edit(a, '3,5', 'Corrección ganadora ficticia')
    await edit(b, '4,5', 'Intención local ficticia')
    await b.getByRole('link', { name: 'Historial', exact: true }).click()
    await create(b, independent, '7')
    await context.setOffline(false)
    await sync(a)
    await expect(a.getByText('Sincronizado', { exact: true })).toBeVisible({ timeout: 25000 })
    await other.setOffline(false)
    await sync(b)
    await expect(b.getByText('Sincronizado', { exact: true })).toBeVisible({ timeout: 25000 })
    milestone('mostrar el conflicto antes de bloquear')
    await record(b, name)
    await expect(b.getByText(/Requiere revisión\. La versión local/)).toBeVisible()
    await expect(b.getByText('4,5 L/s').filter({ visible: true })).toBeVisible()
    await expect(b.getByText('3,5 L/s').filter({ visible: true })).toBeVisible()
    await other.setOffline(true)
    await b.getByRole('button', { name: 'Bloquear espacio' }).click()
    await b.reload()
    await b.getByLabel('Frase de acceso local').fill(phraseB)
    await b.getByRole('button', { name: 'Desbloquear espacio' }).click()
    milestone('reabrir y consultar el conflicto en la planta correspondiente')
    await record(b, name)
    await expect(b.getByText(/Requiere revisión\. La versión local/)).toBeVisible()
    await expect(b.getByText('4,5 L/s').filter({ visible: true })).toBeVisible()
    await expect(b.getByText('3,5 L/s').filter({ visible: true })).toBeVisible()

    milestone('resolver explícitamente después de reabrir la bóveda')
    await b.getByRole('link', { name: 'Revisar conflicto', exact: true }).click()
    await expect(b.getByRole('heading', { name: 'Resolver conflicto', exact: true })).toBeVisible()
    await expect(b.getByRole('heading', { name: 'Diferencias para revisar' })).toBeVisible()
    await expect(b.getByText('Ver registros completos y mediciones compatibles', { exact: true })).toBeVisible()
    const confirmation = b.getByRole('checkbox', { name: 'Revisé la comparación y confirmo mi decisión' })
    await expect(confirmation).toBeVisible()
    expect((await confirmation.boundingBox())?.width).toBeLessThan(24)
    expect(await confirmation.evaluate(element => element.closest('label')!.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
    expect(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await expect(b.getByRole('button', { name: 'Confirmar resolución', exact: true })).toBeDisabled()
    await other.setOffline(false)
    await b.getByRole('button', { name: 'Iniciar sesión para sincronizar', exact: true }).click()
    await b.getByLabel('Correo electrónico', { exact: true }).fill(process.env.XIE_TEST_EMAIL_D!)
    await b.getByLabel('Contraseña', { exact: true }).fill(process.env.XIE_TEST_PASSWORD_D!)
    await b.getByRole('button', { name: 'Iniciar sesión', exact: true }).click()
    await expect(b.getByText('PTAP ficticia', { exact: true })).toBeVisible()
    await b.getByLabel('Frase de acceso local', { exact: true }).fill(phraseB)
    await b.getByRole('button', { name: 'Desbloquear espacio', exact: true }).click()
    await record(b, name)
    await b.getByRole('link', { name: 'Revisar conflicto', exact: true }).click()
    await expect(b.getByRole('heading', { name: 'Resolver conflicto', exact: true })).toBeVisible()
    const confirm = async () => {
      await b.getByLabel('Estrategia', { exact: true }).selectOption('reapply')
      await b.getByLabel('Motivo de la resolución', { exact: true }).fill('Resolución ficticia revisada')
      await b.getByRole('checkbox', { name: 'Revisé la comparación y confirmo mi decisión', exact: true }).check()
      await b.getByRole('button', { name: 'Confirmar resolución', exact: true }).click()
    }
    await expect(b.getByText(/Servidor: Caudal · 3,5 L\/s/)).toBeVisible()
    await b.getByText('Ver registros completos y mediciones compatibles', { exact: true }).click()
    await expect(b.getByText('3,5 L/s', { exact: true })).toBeVisible()
    await context.setOffline(true)
    await edit(a, '5,5', 'Actualización mientras se compara')
    await context.setOffline(false)
    await sync(a)
    await expect(a.getByText('Sincronizado', { exact: true })).toBeVisible({ timeout: 25000 })
    await confirm()
    await expect(b.getByRole('alert')).toHaveText(/versión del servidor cambió/)
    await expect(b.getByText(/Servidor: Caudal · 5,5 L\/s/)).toBeVisible()
    await expect(b.getByText('5,5 L/s', { exact: true })).toBeVisible()
    await confirm()
    await expect(b.getByRole('heading', { name: 'Historial de conflictos', exact: true })).toBeVisible()
    await expect(b.getByText('Sincronizado', { exact: true })).toBeVisible({ timeout: 25000 })
    await sync(a)
    await expect(a.getByText('4,5 L/s').filter({ visible: true })).toBeVisible({ timeout: 25000 })

    milestone('rechazar la descarga de otra organización')
    const outsider = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_PUBLISHABLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const login = await outsider.auth.signInWithPassword({
      email: process.env.XIE_TEST_EMAIL_B!, password: process.env.XIE_TEST_PASSWORD_B!,
    })
    expect(Boolean(login.data.session)).toBe(true)
    const denied = await outsider.rpc('pull_operation_log_changes', {
      organization: process.env.XIE_TEST_ORG_C!, cursor_position: '0', page_size: 1,
    })
    expect(denied.data).toEqual({ status: 'forbidden' })
    await outsider.auth.signOut({ scope: 'local' })
  } finally {
    await other.close()
  }
})
