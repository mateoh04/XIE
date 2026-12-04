import { createClient } from '@supabase/supabase-js'
import { expect, test } from '@playwright/test'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

function required(name: string) {
  const value = process.env[name]
  if (!value) throw new Error('Falta la variable de integración ' + name)
  return value
}

function account(suffix: string) {
  const field = (name: string) => required('XIE_TEST_' + name + '_' + suffix)
  return {
    email: field('EMAIL'), password: field('PASSWORD'), organization: field('ORGANIZATION'),
    org: field('ORG'), user: field('USER'), log: field('LOG'), aqueduct: field('AQUEDUCT'), plant: field('PLANT'),
  }
}

test('Supabase Auth y Data API aíslan dos cuentas reales de prueba', async ({ page }) => {
  test.skip(process.env.XIE_AUTH_E2E !== '1', 'Requiere Supabase local provisionado automáticamente')
  const api = new URL(required('VITE_SUPABASE_URL'))
  if (!['localhost', '127.0.0.1', '[::1]'].includes(api.hostname)) throw new Error('La prueba requiere una API local.')
  const publicKey = required('VITE_SUPABASE_PUBLISHABLE_KEY')
  const makeClient = () => createClient(api.origin, publicKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const first = account('A')
  const second = account('B')
  expect(first.org).not.toBe(second.org)
  expect(first.user).not.toBe(second.user)

  await test.step('denegar acceso anónimo', async () => {
    const client = makeClient()
    for (const table of ['organizations', 'organization_members', 'operation_logs']) {
      const response = await client.from(table).select('*')
      expect([401, 403]).toContain(response.status)
    }
  })

  for (const [current, other] of [[first, second], [second, first]]) {
    await test.step('emitir JWT y aplicar RLS con un usuario ordinario', async () => {
      const client = makeClient()
      const result = await client.auth.signInWithPassword({ email: current.email, password: current.password })
      const token = result.data.session?.access_token
      if (!token) throw new Error('Supabase Auth no emitió un token de usuario.')
      const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
      expect(payload.role).toBe('authenticated')
      expect(payload.sub).toBe(current.user)

      const ownOrg = await client.from('organizations').select('id')
      const ownLog = await client.from('operation_logs').select('id')
      expect(ownOrg.error === null && ownLog.error === null).toBe(true)
      expect(ownOrg.data).toEqual([{ id: current.org }])
      expect(ownLog.data).toEqual([{ id: current.log }])
      for (const [table, id] of [['organizations', other.org], ['operation_logs', other.log]]) {
        const response = await client.from(table).select('id').eq('id', id)
        expect(response.error === null).toBe(true)
        expect(response.data).toEqual([])
      }

      const denied = await Promise.all([
        client.from('organization_members').update({ active: false }).eq('organization_id', current.org),
        client.from('organization_members').insert({ organization_id: other.org, user_id: current.user, active: true }),
        client.from('organization_members').delete().eq('organization_id', current.org),
        client.from('operation_logs').insert({
          id: crypto.randomUUID(), organization_id: current.org, aqueduct_id: current.aqueduct,
          plant_id: current.plant, recorded_at: new Date().toISOString(), responsible_name: 'Operador ficticio',
        }),
        client.from('operation_logs').update({ notes: 'Intento de cambio ficticio' }).eq('id', current.log),
        client.from('operation_logs').delete().eq('id', current.log),
      ])
      expect(denied.map(response => response.status)).toEqual(Array(denied.length).fill(403))
      await client.auth.signOut({ scope: 'local' })
    })
  }

  await test.step('conservar el registro y el outbox de demostración', async () => {
    await page.goto('/')
    await page.getByRole('link', { name: 'Nuevo registro' }).click()
    await page.getByLabel('Responsable').fill('Operador ficticio de integración')
    await page.getByLabel('Caudal (L/s)').fill('1,25')
    await page.getByRole('button', { name: 'Guardar registro' }).click()
    await expect(page.getByText('Guardado en este dispositivo', { exact: true })).toBeVisible()
  })
  const record = page.url()

  const signIn = async (email: string, password: string) => {
    await page.getByLabel('Correo electrónico').fill(email)
    await page.getByLabel('Contraseña').fill(password)
    await page.getByRole('button', { name: 'Iniciar sesión' }).click()
  }
  await test.step('autenticar, rechazar credenciales inválidas y comprobar sesión en memoria', async () => {
    await page.goto('/acceso')
    await signIn(first.email, crypto.randomUUID())
    await expect(page.getByRole('alert')).toContainText('No se pudo iniciar sesión')
    await signIn(first.email, first.password)
    await expect(page.getByText(first.organization, { exact: true })).toBeVisible()
    await expect(page.getByText(second.organization, { exact: true })).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible()
    await expect(page.getByText(first.organization, { exact: true })).toHaveCount(0)
    await signIn(first.email, first.password)
    await expect(page.getByText(first.organization, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
    await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible()
    await signIn(second.email, second.password)
    await expect(page.getByText(second.organization, { exact: true })).toBeVisible()
    await expect(page.getByText(first.organization, { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
    await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible()
  })

  await page.goto(record)
  await expect(page.getByText('1,25 L/s', { exact: true }).filter({ visible: true })).toBeVisible()
  await expect(page.getByText('Pendiente de sincronización', { exact: true })).toBeVisible()
})
