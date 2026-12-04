import { expect, test } from '@playwright/test'

test.use({ trace: 'off', screenshot: 'off', video: 'off' })

test('Supabase Auth y Data API aíslan dos cuentas reales de prueba', async ({ page }) => {
  test.skip(process.env.XIE_AUTH_E2E !== '1', 'Requiere Supabase local y dos cuentas de prueba provisionadas')
  const first = {
    email: process.env.XIE_TEST_EMAIL_A,
    password: process.env.XIE_TEST_PASSWORD_A,
    organization: process.env.XIE_TEST_ORG_A,
  }
  const second = {
    email: process.env.XIE_TEST_EMAIL_B,
    password: process.env.XIE_TEST_PASSWORD_B,
    organization: process.env.XIE_TEST_ORG_B,
  }
  if (!first.email || !first.password || !first.organization || !second.email || !second.password ||
      !second.organization || first.email === second.email || first.organization === second.organization) {
    throw new Error('Configura dos cuentas ficticias distintas y los nombres de sus organizaciones de prueba.')
  }

  await page.goto('/acceso')
  for (const [current, other] of [[first, second], [second, first]]) {
    await page.getByLabel('Correo electrónico').fill(current.email!)
    await page.getByLabel('Contraseña').fill(current.password!)
    await page.getByRole('button', { name: 'Iniciar sesión' }).click()
    await expect(page.getByText(current.organization!, { exact: true })).toBeVisible()
    await expect(page.getByText(other.organization!, { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Cerrar sesión' }).click()
    await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible()
  }
})
