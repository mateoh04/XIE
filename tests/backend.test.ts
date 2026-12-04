// @vitest-environment node
import { readdir, readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { expect, test } from 'vitest'
import { publicSupabaseConfig } from '../src/infrastructure/public-config'

test('ejecuta la migración y verifica RLS con roles PostgreSQL ordinarios', async () => {
  const pg = new PGlite()
  try {
    // Supabase normally supplies these roles and maps verified JWT claims into the SQL session.
    await pg.exec(`
      create role anon;
      create role authenticated;
      create role service_role;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated;
    `)
    const migrations = 'supabase/migrations/'
    for (const name of (await readdir(migrations)).filter(name => name.endsWith('.sql')).sort()) {
      await pg.exec(await readFile(migrations + name, 'utf8'))
    }
    await pg.exec(await readFile('tests/sql/tenant-rls.sql', 'utf8'))
    await pg.exec(await readFile('tests/sql/sync-protocol.sql', 'utf8'))
    expect((await pg.query('select count(*) as count from public.organizations')).rows).toEqual([{ count: 0 }])
  } finally {
    await pg.close()
  }
}, 30_000)

test('acepta claves públicas y rechaza claves privilegiadas y orígenes inseguros', () => {
  const origin = 'https://example.invalid'
  const jwt = (role: string) => 'header.' + Buffer.from(JSON.stringify({ role })).toString('base64url') + '.signature'
  expect(publicSupabaseConfig(origin, 'sb_publishable_fixture')).toEqual({ url: origin, key: 'sb_publishable_fixture' })
  expect(publicSupabaseConfig('http://127.0.0.1:54321', jwt('anon'))).not.toBeNull()
  expect(publicSupabaseConfig(origin, jwt('service_role'))).toBeNull()
  expect(publicSupabaseConfig(origin, 'sb_secret_fixture')).toBeNull()
  expect(publicSupabaseConfig('http://example.invalid', jwt('anon'))).toBeNull()
  expect(publicSupabaseConfig('https://example.invalid?private=value', jwt('anon'))).toBeNull()
})
