import { expect, test } from '@playwright/test'

test('la estrategia de resolución tiene una etiqueta exacta independiente de sus opciones', async ({ page }) => {
  await page.goto('/tests/browser-storage/vault.html')
  await page.evaluate(async () => {
    const fixture = await import('/tests/browser-storage/workspace.tsx' as string) as typeof import('./workspace')
    await fixture.startWorkspace(true)
  })
  await page.getByRole('link', { name: 'Revisar conflicto', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Resolver conflicto', exact: true })).toBeVisible()
  const strategy = page.getByLabel('Estrategia', { exact: true })
  await expect(strategy).toBeVisible()
  await strategy.selectOption('manual')
  await expect(page.getByLabel('Responsable', { exact: true })).toBeVisible()
})

test('reproduce el selector ambiguo de Responsable y guarda tras llenar el formulario correcto', async ({ page, context }) => {
  await page.goto('/tests/browser-storage/vault.html')
  await page.evaluate(async () => {
    const fixture = await import('/tests/browser-storage/workspace.tsx' as string) as typeof import('./workspace')
    await fixture.startWorkspace()
  })
  await context.setOffline(true)
  await page.getByRole('link', { name: 'Corregir registro' }).click()
  await page.getByLabel('Caudal (L/s)').fill('4,5')
  await page.getByLabel('Motivo de la corrección').fill('Corrección ficticia')
  await page.getByRole('button', { name: 'Guardar corrección' }).click()
  await expect(page.getByRole('heading', { name: 'Detalle del registro' })).toBeVisible()
  await page.getByRole('link', { name: 'Historial', exact: true }).click()
  // Model the point where the locator resolves before the route transition has committed.
  const misplaced = 'Independiente ficticio'
  await page.getByLabel('Responsable').fill(misplaced)
  await expect(page.getByLabel('Buscar por responsable o notas')).toHaveValue(misplaced)
  await page.getByRole('link', { name: 'Nuevo registro' }).click()
  await expect(page.getByRole('heading', { name: 'Nuevo registro', exact: true })).toBeVisible()
  const responsible = page.getByLabel('Responsable', { exact: true })
  await expect(responsible).toHaveValue('')
  await expect(page.locator('input[type=date]')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/)
  await expect(page.locator('input[type=time]')).toHaveValue(/^\d{2}:\d{2}$/)
  const flow = page.getByLabel('Caudal (L/s)', { exact: true })
  await expect(flow).toBeEmpty()
  await expect(flow).toHaveAttribute('required', '')
  await flow.fill('7')
  await expect(page.getByText('Borrador guardado en este dispositivo', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Guardar registro' }).click()
  await expect(page.getByRole('alert')).toHaveAttribute('data-storage-error', 'StorageFault:FORM_REQUIRED_RESPONSIBLE')
  await expect(page.getByLabel('Caudal (L/s)', { exact: true })).toHaveValue('7')
  await responsible.fill(misplaced)
  await expect(page.getByText('Borrador guardado en este dispositivo', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Guardar registro' }).click()
  await expect(page.getByRole('heading', { name: 'Detalle del registro' })).toBeVisible().catch(async error => {
    throw new Error(await page.locator('[data-storage-error]').getAttribute('data-storage-error', { timeout: 1000 }).catch(() => null) || error.message)
  })
})

test('guarda un registro independiente mientras otras escrituras duplican la actividad de la bóveda', async ({ page }) => {
  await page.goto('/tests/browser-storage/vault.html')
  const result = await page.evaluate(async () => {
    const vault = await import('/src/infrastructure/vault.ts' as string) as typeof import('../../src/infrastructure/vault')
    const repo = await import('/src/infrastructure/repository.ts' as string) as typeof import('../../src/infrastructure/repository')
    const reconciliation = await import('/src/infrastructure/sync-reconciliation.ts' as string) as typeof import('../../src/infrastructure/sync-reconciliation')
    const diagnostics = await import('/src/infrastructure/storage-diagnostics.ts' as string) as typeof import('../../src/infrastructure/storage-diagnostics')
    const events: unknown[] = []
    window.addEventListener('xie:storage-diagnostic', event => events.push((event as CustomEvent).detail))
    const userId = crypto.randomUUID()
    const organizationId = crypto.randomUUID()
    const aqueductId = crypto.randomUUID()
    const plantId = crypto.randomUUID()
    const parameterId = crypto.randomUUID()
    const scope = { userId, organizationId }
    const phrase = 'Frase ficticia temporal ' + crypto.randomUUID()
    const workspace = await vault.provision(scope, {
      verifiedAt: Date.now(), organization: { id: organizationId, name: 'Demo', isDemo: false },
      aqueducts: [{ id: aqueductId, organizationId, location: '', name: 'Demo' }],
      plants: [{ id: plantId, aqueductId, name: 'Demo' }],
      parameters: [{ id: parameterId, plantId, code: 'flow', label: 'Caudal', unit: 'L/s',
        required: true, active: true, version: 1, displayOrder: 0 }],
    }, phrase, 7, 10)
    const db = workspace.database
    const input = { organizationId, aqueductId, plantId, date: '2026-01-02', time: '10:00',
      responsibleName: 'Fixture', notes: '', maintenanceDescription: '', readings: { [parameterId]: { value: '7' } },
    }
    try {
      const previous = await workspace.commit(() => repo.saveLog(db, input, { actorId: userId }), 'form')
      const draft = { id: 'independent', input, reason: '', parameterSignature: '',
        writeId: crypto.randomUUID() }
      await workspace.commit(() => db.drafts.put(draft), 'draft')
      const sync = workspace.commit(async () => {
        await reconciliation.preserveReview(db, await reconciliation.pendingByVersion(db, previous.id), 'conflict')
        await db.metadata.put({ key: reconciliation.cursorKey, value: '1' })
      }, 'sync')
      const form = workspace.commit(() => repo.saveLog(db, input, {
        actorId: userId, draft: { id: draft.id, writeId: draft.writeId },
      }), 'form')
      await Promise.all([repo.getRecord(previous.id, db), sync, form])
      workspace.close()
      const reopened = await vault.unlock(scope, phrase)
      const state = {
        logs: await reopened.database.operationLogs.count(), outbox: await reopened.database.outbox.count(),
        conflicts: await reopened.database.syncConflicts.count(), drafts: await reopened.database.drafts.count(),
        cursor: (await reopened.database.metadata.get(reconciliation.cursorKey))?.value,
      }
      reopened.close()
      return { state }
    } catch (error) {
      workspace.close()
      return { diagnostic: diagnostics.classifyStorageError(error), events }
    }
  })
  expect(result).toEqual({ state: { logs: 2, outbox: 2, conflicts: 1, drafts: 0, cursor: '1' } })
})
