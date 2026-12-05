// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'

const run = promisify(execFile)
const root = process.cwd()
const publicUrl = 'https://xie-demo-build-fixture.example.invalid'
const publicKey = 'sb_publishable_xie_build_fixture'
const metadata = 'xie_vercel_metadata_fixture_no_bundle'
const observability = 'xie_observability_fixture_no_bundle'
const privateKey = 'sb_secret_xie_build_fixture'
const serviceJwt = 'fixture.' + Buffer.from('{"role":"service_role"}').toString('base64url') + '.signature'
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITE_')))

async function withBuild(variables: Record<string, string>, verify: (output: string, directory: string, passed: boolean) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'xie-build-env-'))
  const outDir = join(directory, 'dist')
  const vite = pathToFileURL(resolve(root, 'node_modules/vite/dist/node/index.js')).href
  try {
    const result = await run(process.execPath, ['--input-type=module', '-e', `
      import { build } from ${JSON.stringify(vite)};
      try {
        await build({
          root: ${JSON.stringify(root)},
          configFile: ${JSON.stringify(resolve(root, 'vite.config.ts'))},
          build: { outDir: ${JSON.stringify(outDir)} },
          plugins: [{
            name: 'xie-build-env-probe',
            transform(code, id) {
              // Exercise Vite's full environment object, even if application code uses named properties.
              if (id.endsWith('/src/main.tsx')) return code + '\\nglobalThis.xieBuildEnvProbe = import.meta.env;'
            }
          }]
        });
      } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
      }
    `], { cwd: directory, env: { ...baseEnv, NODE_ENV: 'production', ...variables } }).then(
      ({ stdout, stderr }) => ({ output: stdout + stderr, passed: true }),
      (error: { stdout?: string; stderr?: string }) => ({ output: (error.stdout ?? '') + (error.stderr ?? ''), passed: false }),
    )
    await verify(result.output, outDir, result.passed)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

test.each([
  { name: 'modo demostración', variables: {}, configured: false },
  { name: 'configuración pública', configured: true, variables: {
    VITE_SUPABASE_URL: publicUrl, VITE_SUPABASE_PUBLISHABLE_KEY: publicKey,
  } },
  { name: 'configuración pública y metadatos Vercel', configured: true, variables: {
    VITE_SUPABASE_URL: publicUrl, VITE_SUPABASE_PUBLISHABLE_KEY: publicKey,
    VITE_VERCEL_ENV: 'production', VITE_VERCEL_URL: metadata, VITE_VERCEL_GIT_COMMIT_MESSAGE: metadata,
    VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG: JSON.stringify({ fixture: observability }),
    SUPABASE_SERVICE_ROLE_KEY: privateKey, DATABASE_PASSWORD: 'xie_database_password_fixture',
  } },
])('genera dist seguro para $name', async ({ variables, configured }) => {
  await withBuild(variables as Record<string, string>, async (output, outDir, passed) => {
    expect(passed, output).toBe(true)
    const files = await readdir(outDir, { recursive: true, withFileTypes: true })
    const text = (await Promise.all(files.filter(file => file.isFile()).map(file =>
      readFile(join(file.parentPath, file.name), 'utf8')))).join('\n')
    expect(text).toContain('xieBuildEnvProbe')
    expect(text.includes(publicUrl)).toBe(configured)
    expect(text.includes(publicKey)).toBe(configured)
    for (const forbidden of [metadata, observability, 'VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG',
      'VITE_VERCEL_ENV', 'VITE_VERCEL_URL', privateKey, serviceJwt, 'xie_database_password_fixture']) {
      expect(text.includes(forbidden)).toBe(false)
    }
    const worker = await readFile(join(outDir, 'sw.js'), 'utf8')
    expect(worker).toContain('precacheAndRoute')
    expect(worker).toMatch(/assets\/index-.*\.js/)
  })
}, 90_000)

test.each([
  ['VITE_SUPABASE_PUBLISHABLE_KEY', privateKey],
  ['VITE_SUPABASE_PUBLISHABLE_KEY', serviceJwt],
  ['VITE_DATABASE_PASSWORD', 'xie_unexpected_password_fixture'],
  ['VITE_SUPABASE_URL_PRIVATE', 'xie_prefixed_url_fixture'],
  ['VITE_SUPABASE_PUBLISHABLE_KEY_EXTRA', 'xie_prefixed_key_fixture'],
  ['VITE_VERCEL_ENV_EXTRA', 'xie_prefixed_metadata_fixture'],
  ['VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG_EXTRA', 'xie_prefixed_observability_fixture'],
  ['VITE_VERCEL_URL', privateKey],
  ['VITE_SUPABASE_URL', 'https://fixture-user:fixture-password@example.invalid'],
])('rechaza %s cuando no cumple la política de compilación %#', async (name, value) => {
  await withBuild({ VITE_SUPABASE_URL: publicUrl, VITE_SUPABASE_PUBLISHABLE_KEY: publicKey, [name]: value },
    async (output, outDir, passed) => {
      expect(passed).toBe(false)
      expect(output).toContain(name)
      expect(output.includes(value)).toBe(false)
      await expect(readdir(outDir)).rejects.toMatchObject({ code: 'ENOENT' })
    })
}, 30_000)
