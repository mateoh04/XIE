import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import ExcelJS from 'exceljs'
import { pdfContent } from '../pdf-content'
import { downloadPreparedReport } from '../report-download'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

const phrase = () => 'Frase ficticia ' + crypto.randomUUID()
async function login(page: Page, suffix: string) {
  const email = process.env['XIE_TEST_EMAIL_' + suffix]
  const password = process.env['XIE_TEST_PASSWORD_' + suffix]
  if (!email || !password) throw new Error('Faltan las cuentas ficticias provisionadas.')
  await page.getByLabel('Correo electrónico').fill(email)
  await page.getByLabel('Contraseña').fill(password)
  await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  await expect(page.getByText(process.env['XIE_TEST_ORGANIZATION_' + suffix]!, { exact: true })).toBeVisible()
}

async function save(page: Page, name: string, reading: string) {
  await page.getByRole('link', { name: 'Nuevo registro', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Nuevo registro', exact: true })).toBeVisible()
  await page.getByLabel('Responsable', { exact: true }).fill(name)
  await page.getByLabel('Caudal (L/s)', { exact: true }).fill(reading)
  await page.getByRole('button', { name: 'Guardar registro' }).click()
  await expect(page.getByText('Guardado en este dispositivo', { exact: true })).toBeVisible()
  return page.url()
}

async function openVault(page: Page, passphrase: string) {
  await page.getByLabel('Frase de acceso local').fill(passphrase)
  await page.getByRole('button', { name: 'Desbloquear espacio' }).click()
}

test('reabre la bóveda autenticada sin red y aísla cuentas y demostración', async ({ page, context }) => {
  test.skip(process.env.XIE_AUTH_E2E !== '1', 'Requiere Supabase local provisionado')
  test.setTimeout(90_000)
  const passphrase = phrase()
  const secondPassphrase = phrase()
  // This regression exercises retained local operations during a transport outage.
  await context.route('**/rest/v1/rpc/apply_operation_log', route => route.abort())
  await page.goto('/')
  await expect(page.getByText(/Lista para usar sin conexión/)).toBeVisible()
  await save(page, 'Operador ficticio de la demostración', '2')
  await page.getByRole('link', { name: 'Acceso de organizaciones' }).click()
  await login(page, 'A')
  await page.getByRole('button', { name: 'Habilitar acceso sin conexión' }).click()
  await page.getByLabel('Frase de acceso local').fill(passphrase)
  await page.getByLabel('Confirmar frase local').fill(passphrase)
  await page.getByRole('button', { name: 'Crear espacio protegido' }).click()
  await expect(page.getByRole('heading', { name: 'Bitácora PTAP' })).toBeVisible()
  const first = await save(page, 'Operador ficticio protegido A', '0')
  await page.getByRole('link', { name: 'Volver al historial' }).click()
  await expect(page.getByRole('link', { name: /Operador ficticio protegido A/ })).toBeVisible()

  const storage = await page.evaluate(async () => {
    const databases = (await indexedDB.databases()).map(database => database.name)
    const encrypted = await new Promise<boolean>((resolve, reject) => {
      const request = indexedDB.open('xie-protected')
      request.onerror = reject
      request.onsuccess = () => {
        const db = request.result
        const read = db.transaction('vaults').objectStore('vaults').getAll()
        read.onerror = reject
        read.onsuccess = () => {
          const row = read.result[0]
          resolve(read.result.length === 1 && row.ciphertext instanceof ArrayBuffer &&
            !JSON.stringify(row).includes('Operador ficticio protegido A') &&
            !new TextDecoder().decode(row.ciphertext).includes('Operador ficticio protegido A'))
          db.close()
        }
      }
    })
    return { encrypted, plaintextDatabase: databases.some(name => name?.startsWith('xie-memory')) }
  })
  expect(storage).toEqual({ encrypted: true, plaintextDatabase: false })

  const documentTitle = 'Documento ficticio ' + crypto.randomUUID().slice(0, 8)
  const updatedTitle = documentTitle + ' actualizado'
  const activityTitle = documentTitle + ' · actividad interna'
  const today = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'America/Bogota' }).format()
  const documentContents = Buffer.from('%PDF-1.4\nArchivo ficticio de pruebas')
  test.info().annotations.push({ type: 'sync-checkpoint', description: 'cargar documento y reintentar tras perder la respuesta' })
  async function documents() {
    const more = page.getByRole('link', { name: 'Más', exact: true })
    if (await more.isVisible()) await more.click()
    await page.getByRole('link', { name: 'Documentos', exact: true }).click()
  }
  await documents()
  await page.getByRole('button', { name: 'Añadir documento', exact: true }).click()
  const documentForm = page.getByRole('form', { name: 'Añadir documento', exact: true })
  await expect(documentForm.getByRole('heading', { name: 'Añadir documento' })).toBeFocused()
  await page.getByLabel('Título', { exact: true }).fill(documentTitle)
  await documentForm.getByRole('combobox', { name: 'Acueducto', exact: true }).selectOption(process.env.XIE_TEST_AQUEDUCT_A!)
  await documentForm.getByRole('combobox', { name: 'Planta', exact: true }).selectOption(process.env.XIE_TEST_PLANT_A!)
  await documentForm.getByLabel('Fecha del documento', { exact: true }).fill('2026-12-06')
  await documentForm.getByLabel('Fecha de vencimiento', { exact: true }).fill(today)
  await page.getByLabel('Archivo · máximo 2 MiB').setInputFiles({
    name: 'documento-ficticio.pdf', mimeType: 'application/pdf', buffer: documentContents,
  })
  let lostResponse = false
  await context.route('**/rest/v1/rpc/manage_organization_document', async route => {
    if (lostResponse || route.request().postDataJSON()?.action !== 'create') { await route.continue(); return }
    lostResponse = true
    const response = await route.fetch()
    await response.dispose()
    await route.abort()
  })
  await page.getByRole('button', { name: 'Guardar documento', exact: true }).click()
  await page.getByRole('button', { name: 'Reintentar carga' }).click()
  await expect(page.getByRole('link', { name: new RegExp(documentTitle) })).toHaveCount(1)
  await page.getByRole('link', { name: new RegExp(documentTitle) }).click()
  const editDocument = page.getByRole('button', { name: 'Editar metadatos', exact: true })
  const editForm = page.getByRole('form', { name: 'Editar metadatos', exact: true })
  for (const operation of ['title', 'archive', 'restore']) {
    await editDocument.click()
    await expect(editForm.getByRole('heading', { name: 'Editar metadatos' })).toBeFocused()
    await expect(editForm.getByRole('combobox', { name: 'Acueducto', exact: true })).toHaveValue(process.env.XIE_TEST_AQUEDUCT_A!)
    await expect(editForm.getByRole('combobox', { name: 'Planta', exact: true })).toHaveValue(process.env.XIE_TEST_PLANT_A!)
    await expect(editForm.getByLabel('Fecha del documento', { exact: true })).toHaveValue('2026-12-06')
    if (operation === 'title') await editForm.getByRole('textbox', { name: 'Título' }).fill(updatedTitle)
    else await editForm.getByRole('checkbox', { name: 'Archivado' }).setChecked(operation === 'archive')
    await editForm.getByRole('button', { name: 'Guardar documento' }).click()
    await expect(editForm).toHaveCount(0)
  }
  await expect(page.getByRole('heading', { name: updatedTitle, exact: true })).toBeVisible()
  const documentDate = page.locator('.values > div').filter({ has: page.getByText('Fecha del documento', { exact: true }) }).locator('dd')
  await expect(documentDate).toHaveText('6/12/2026')
  await page.getByRole('button', { name: 'Guardar para consultar sin conexión' }).click()
  await expect(page.getByText('Copia disponible sin conexión.', { exact: true })).toBeVisible()
  async function obligations() {
    const more = page.getByRole('link', { name: 'Más', exact: true })
    if (await more.isVisible()) await more.click()
    await page.getByRole('link', { name: 'Obligaciones', exact: true }).click()
  }
  async function guidance() {
    const more = page.getByRole('link', { name: 'Más', exact: true })
    if (await more.isVisible()) await more.click()
    await page.getByRole('link', { name: 'Orientación', exact: true }).click()
    await page.getByRole('link', { name: /^Identificar la modalidad de gestión/ }).first().click()
  }
  let activityWrites = 0
  await context.route('**/rest/v1/rpc/manage_organization_activity', async route => {
    if (route.request().postDataJSON()?.action === 'save') activityWrites++
    await route.continue()
  })
  test.info().annotations.push({ type: 'sync-checkpoint', description: 'preparar actividad orientativa y comprobar vencimiento derivado' })
  const moreForHelp = page.getByRole('link', { name: 'Más', exact: true })
  if (await moreForHelp.isVisible()) await moreForHelp.click()
  await page.getByRole('link', { name: 'Ayuda', exact: true }).click()
  await expect(page).toHaveURL(/\/acceso\/ayuda\?planta=/)
  await page.getByRole('link', { name: /^Primeros pasos/ }).click()
  await expect(page.getByRole('heading', { name: 'Qué es XIE' })).toBeVisible()
  await expect(page.getByText('Espacio de organización', { exact: true })).toBeVisible()
  await guidance()
  await page.getByRole('link', { name: 'Preparar actividad manual' }).click()
  await expect(page.getByText(updatedTitle, { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Revisar actividad sugerida' }).click()
  const activityForm = page.getByRole('form', { name: 'Datos de la actividad' })
  await expect(activityForm.getByRole('textbox', { name: 'Título' })).toHaveValue('Identificar la modalidad de gestión')
  const manualDate = activityForm.getByLabel('Fecha límite', { exact: true })
  const confirmDate = activityForm.getByRole('checkbox', { name: 'Confirmo la fecha que ingresé' })
  await expect(manualDate).toHaveValue('')
  await expect(manualDate).toHaveAttribute('required', '')
  await expect(confirmDate).toHaveAttribute('required', '')
  await activityForm.getByRole('button', { name: 'Guardar actividad' }).click()
  expect(activityWrites).toBe(0)
  await activityForm.getByRole('textbox', { name: 'Título' }).fill(activityTitle)
  await manualDate.fill(today)
  await confirmDate.check()
  await activityForm.getByRole('combobox', { name: 'Acueducto', exact: true }).selectOption(process.env.XIE_TEST_AQUEDUCT_A!)
  await activityForm.getByRole('combobox', { name: 'Planta', exact: true }).selectOption(process.env.XIE_TEST_PLANT_A!)
  await activityForm.getByRole('button', { name: 'Guardar actividad' }).click()
  await expect(page.getByText('Actividad guardada.', { exact: true })).toBeVisible()
  expect(activityWrites).toBe(1)

  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Espacio de trabajo bloqueado' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Continuar sin conexión', exact: true })).toBeVisible()
  await expect(page.getByText('El inicio de sesión remoto requiere conexión.')).toBeVisible()
  const localFirst = await page.locator('form').first().getByRole('button', { name: 'Desbloquear espacio' }).count()
  expect(localFirst).toBe(1)
  await expect(page.getByText('Operador ficticio protegido A')).toHaveCount(0)
  await openVault(page, phrase())
  await expect(page.getByRole('alert')).toContainText('frase de acceso es incorrecta')
  await openVault(page, passphrase)
  await expect(page.getByText('Acceso local sin conexión', { exact: true })).toBeVisible()
  test.info().annotations.push({ type: 'sync-checkpoint', description: 'consultar calendario después de desbloquear sin red' })
  await obligations()
  await expect(page.getByText(updatedTitle, { exact: true })).toBeVisible()
  await expect(page.getByText(activityTitle, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Añadir actividad' })).toBeDisabled()
  await guidance()
  await expect(page.getByText('La creación de actividades requiere conexión.')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Preparar actividad manual' })).toHaveCount(0)
  expect(activityWrites).toBe(1)
  test.info().annotations.push({ type: 'sync-checkpoint', description: 'consultar y liberar la copia después de reabrir sin red' })
  await documents()
  await page.getByRole('searchbox', { name: 'Buscar documentos' }).fill(documentTitle)
  await page.getByRole('link', { name: new RegExp(documentTitle) }).click()
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Descargar archivo' }).click()
  const downloaded = await downloading
  expect(await readFile((await downloaded.path())!)).toEqual(documentContents)
  await page.getByRole('button', { name: 'Liberar copia local' }).click()
  await expect(page.getByText('Archivo disponible en línea', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Descargar archivo' })).toBeDisabled()
  await page.getByRole('link', { name: 'Inicio', exact: true }).click()
  test.info().annotations.push({ type: 'sync-checkpoint', description: 'regresión de bitácora e informes tras la copia documental' })
  await save(page, 'Operador ficticio sin red', '1,25')
  // A full navigation (including browser history) starts locked.
  await page.getByRole('link', { name: 'Historial', exact: true }).click()
  await page.getByRole('link', { name: /Operador ficticio protegido A/ }).click()
  await page.getByRole('link', { name: 'Corregir registro' }).click()
  await page.getByLabel('Caudal (L/s)').fill('3,75')
  await page.getByLabel('Motivo de la corrección').fill('Corrección ficticia sin red')
  await page.getByRole('button', { name: 'Guardar corrección' }).click()
  await expect(page.getByText('3,75 L/s').filter({ visible: true })).toBeVisible()
  await page.getByText('Versión 1 · Creación del registro').click()
  await expect(page.getByText('0 L/s')).toBeVisible()
  if (await page.getByRole('link', { name: 'Más', exact: true }).isVisible()) await page.getByRole('link', { name: 'Más', exact: true }).click()
  await page.getByRole('link', { name: 'Ajustes', exact: true }).click()
  const configuration = page.getByRole('region', { name: 'Configuración de PTAP' })
  await expect(configuration.getByText(/Copia local · Versión \d+/)).toBeVisible()
  await expect(configuration.getByText('Caudal', { exact: true })).toBeVisible()
  await expect(configuration.getByRole('button', { name: 'Consultar historial de configuración' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /Pendiente de sincronización/ })).toHaveCount(3)

  await page.getByRole('link', { name: 'Informes', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Informes', exact: true })).toBeVisible()
  await expect(page.getByText('Pendientes excluidos', { exact: true })).toBeVisible()
  await page.getByRole('checkbox', { name: 'Incluir registros pendientes sin conflicto', exact: true }).check()
  await expect(page.getByText(/Informe provisional/)).toBeVisible()
  const pdf = await downloadPreparedReport(page, 'Exportar PDF')
  expect(pdf.suggestedFilename()).toMatch(/_PROVISIONAL\.pdf$/)
  const pdfBytes = await readFile((await pdf.path())!)
  expect(pdfBytes.toString('latin1').startsWith('%PDF-')).toBe(true)
  const pdfData = pdfContent(pdfBytes)
  expect(pdfData.includes('Operador ficticio protegido A')).toBe(true)
  expect(pdfData.includes('Operador ficticio de la demostraci')).toBe(false)
  const xlsx = await downloadPreparedReport(page, 'Exportar Excel')
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile((await xlsx.path())!)
  const operators = workbook.getWorksheet('Registros')!.getColumn(3).values
  expect(operators.includes('Operador ficticio protegido A')).toBe(true)
  expect(operators.includes('Operador ficticio de la demostración')).toBe(false)
  expect(operators.includes(process.env.XIE_TEST_USER_A)).toBe(false)
  const reportUrl = page.url()
  if (await page.getByRole('link', { name: 'Más', exact: true }).isVisible()) await page.getByRole('link', { name: 'Más', exact: true }).click()
  await page.getByRole('link', { name: 'Ajustes', exact: true }).click()
  await expect(page.getByRole('link', { name: /Pendiente de sincronización/ })).toHaveCount(3)

  await page.getByRole('link', { name: 'Informes', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Incluir registros pendientes sin conflicto', exact: true }).check()
  await page.evaluate(() => {
    const paused = new WeakSet<Worker>()
    const post = Worker.prototype.postMessage
    const terminate = Worker.prototype.terminate
    Worker.prototype.postMessage = function (message: unknown, options?: StructuredSerializeOptions | Transferable[]) {
      if (message && typeof message === 'object' && 'report' in message) {
        paused.add(this)
        document.body.dataset.reportWorker = 'pendiente'
        return
      }
      Reflect.apply(post, this, [message, options])
    }
    Worker.prototype.terminate = function () {
      if (paused.has(this)) document.body.dataset.reportWorker = 'cancelado'
      terminate.call(this)
    }
  })
  await page.getByRole('button', { name: 'Exportar PDF', exact: true }).click()
  await expect(page.locator('body')).toHaveAttribute('data-report-worker', 'pendiente')
  await page.getByRole('button', { name: 'Bloquear espacio' }).click()
  await expect(page.getByRole('heading', { name: 'Espacio de trabajo bloqueado' })).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-report-worker', 'cancelado')
  await expect(page.getByText(/^Archivo listo:/)).toHaveCount(0)
  await page.goto(reportUrl)
  await expect(page.getByRole('heading', { name: 'Espacio de trabajo bloqueado' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Exportar Excel', exact: true })).toHaveCount(0)
  await page.goto(first)
  await expect(page.getByRole('heading', { name: 'Espacio de trabajo bloqueado' })).toBeVisible()
  await openVault(page, passphrase)
  await expect(page.getByRole('heading', { name: 'Bitácora PTAP' })).toBeVisible()
  await page.getByRole('link', { name: 'Informes', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Incluir registros pendientes sin conflicto', exact: true }).check()
  await page.getByRole('button', { name: 'Exportar PDF', exact: true }).click()
  await expect(page.getByText(/^Archivo listo:/)).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
  await expect(page.getByRole('heading', { name: 'Continuar sin conexión', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Descargar archivo', exact: true })).toHaveCount(0)
  await openVault(page, passphrase)
  await expect(page.getByRole('heading', { name: 'Bitácora PTAP' })).toBeVisible()
  await page.getByRole('button', { name: 'Bloquear espacio' }).click()
  await context.setOffline(false)
  await login(page, 'B')
  await expect(page.getByRole('button', { name: 'Desbloquear espacio' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Habilitar acceso sin conexión' }).click()
  await page.getByLabel('Frase de acceso local').fill(secondPassphrase)
  await page.getByLabel('Confirmar frase local').fill(secondPassphrase)
  await page.getByRole('button', { name: 'Crear espacio protegido' }).click()
  await expect(page.getByText('Esta planta aún no tiene registros.')).toBeVisible()
  await page.getByRole('link', { name: 'Historial', exact: true }).click()
  await expect(page.getByText('Operador ficticio protegido A')).toHaveCount(0)
  await page.getByRole('link', { name: 'Informes', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Informes', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Vista previa', exact: true })).toBeVisible()
  await expect(page.getByText(/Operador ficticio protegido A/)).toHaveCount(0)
  await page.getByRole('link', { name: 'Historial', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Historial', exact: true })).toBeVisible()
  await save(page, 'Operador ficticio protegido B', '6')
  await page.getByRole('link', { name: 'Informes', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Incluir registros pendientes sin conflicto', exact: true }).check()
  const secondXlsx = await downloadPreparedReport(page, 'Exportar Excel')
  const secondWorkbook = new ExcelJS.Workbook()
  await secondWorkbook.xlsx.readFile((await secondXlsx.path())!)
  const secondOperators = secondWorkbook.getWorksheet('Registros')!.getColumn(3).values
  expect(secondOperators.includes('Operador ficticio protegido B')).toBe(true)
  expect(secondOperators.includes('Operador ficticio protegido A')).toBe(false)
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await login(page, 'A')
  await openVault(page, passphrase)
  await expect(page.getByRole('heading', { name: 'Bitácora PTAP' })).toBeVisible()
  await page.getByRole('link', { name: 'Historial', exact: true }).click()
  await expect(page.getByRole('link', { name: /Operador ficticio protegido A/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Operador ficticio sin red/ })).toBeVisible()

  const membershipFixture = process.env.XIE_TEST_MEMBERSHIP_FIXTURE
  if (!membershipFixture) throw new Error('Falta el verificador local de revocación.')
  await context.setOffline(true)
  expect((await fetch(membershipFixture + '/revoke', { method: 'POST' })).status).toBe(204)
  try {
    await context.setOffline(false)
    await expect(page.getByRole('alert')).toContainText('Se requiere verificar el acceso en línea')
    await expect(page.getByText('Operador ficticio protegido A')).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Espacio de trabajo bloqueado' })).toBeVisible()
    const ownerId = process.env.XIE_TEST_USER_A!
    const organizationId = process.env.XIE_TEST_ORG_A!
    await page.getByLabel('Espacio guardado').selectOption(ownerId + '/' + organizationId)
    await expect(page.getByRole('button', { name: 'Desbloquear espacio' })).toBeDisabled()
  } finally {
    expect((await fetch(membershipFixture + '/restore', { method: 'POST' })).status).toBe(204)
  }

  await page.goto('/')
  await page.getByRole('link', { name: 'Historial', exact: true }).click()
  await expect(page.getByRole('link', { name: /Operador ficticio de la demostración/ })).toBeVisible()
  await expect(page.getByText('Operador ficticio protegido A')).toHaveCount(0)
})
