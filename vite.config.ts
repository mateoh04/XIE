import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { loadEnv } from 'vite'
import { publicSupabaseConfig } from './src/infrastructure/public-config'

// Vercel framework metadata and the build-only observability setting observed in Preview.
const vercelMetadata = new Set([
  'VITE_VERCEL_ENV', 'VITE_VERCEL_TARGET_ENV', 'VITE_VERCEL_URL', 'VITE_VERCEL_BRANCH_URL',
  'VITE_VERCEL_PROJECT_PRODUCTION_URL', 'VITE_VERCEL_DEPLOYMENT_ID', 'VITE_VERCEL_PROJECT_ID',
  'VITE_VERCEL_GIT_PROVIDER', 'VITE_VERCEL_GIT_REPO_SLUG', 'VITE_VERCEL_GIT_REPO_OWNER',
  'VITE_VERCEL_GIT_REPO_ID', 'VITE_VERCEL_GIT_COMMIT_REF', 'VITE_VERCEL_GIT_COMMIT_SHA',
  'VITE_VERCEL_GIT_COMMIT_MESSAGE', 'VITE_VERCEL_GIT_COMMIT_AUTHOR_LOGIN',
  'VITE_VERCEL_GIT_COMMIT_AUTHOR_NAME', 'VITE_VERCEL_GIT_PREVIOUS_SHA', 'VITE_VERCEL_GIT_PULL_REQUEST_ID',
  'VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG',
])
const urlName = 'VITE_SUPABASE_URL'
const keyName = 'VITE_SUPABASE_PUBLISHABLE_KEY'

function rejectVariable(name: string, reason: string): never {
  const label = /^VITE_[A-Z0-9_]{1,75}$/.test(name) ? name : 'Variable VITE_ con nombre no admitido'
  throw new Error(label + ' — ' + reason)
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  for (const [name, value] of Object.entries(env)) {
    if (/SERVICE.?ROLE|SECRET/i.test(name) || /^sb_secret_/i.test(value.trim())) {
      rejectVariable(name, 'retira la credencial privada del entorno de compilación del frontend.')
    }
    const payload = value.trim().split('.')[1]
    if (payload && Buffer.from(payload, 'base64url').toString().includes('"service_role"')) {
      rejectVariable(name, 'el frontend no admite claves service_role.')
    }
    if (name !== urlName && name !== keyName && !vercelMetadata.has(name)) {
      rejectVariable(name, 'variable no admitida en la compilación del frontend.')
    }
  }
  const url = env[urlName]?.trim()
  const key = env[keyName]?.trim()
  if ((url || key) && !publicSupabaseConfig(url, 'sb_publishable_placeholder')) {
    rejectVariable(urlName, 'indica el origen de la API sin credenciales, ruta ni parámetros.')
  }
  const config = publicSupabaseConfig(url, key)
  if (key && !config) {
    rejectVariable(keyName, 'usa una clave pública de Supabase.')
  }
  return {
  worker: { format: 'es' },
  envPrefix: [],
  define: {
    'import.meta.env.VITE_SUPABASE_URL': config ? JSON.stringify(config.url) : 'undefined',
    'import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY': config ? JSON.stringify(config.key) : 'undefined',
  },
  plugins: [react(), VitePWA({
    strategies: 'generateSW', registerType: 'prompt', injectRegister: false,
    manifest: {
      name: 'XIE', short_name: 'XIE', lang: 'es-CO', description: 'Bitácora de operación PTAP',
      theme_color: '#163F35', background_color: '#F6F4ED', display: 'standalone', start_url: '/',
      icons: [
        { src: '/icons/xie-192.png', sizes: '192x192', type: 'image/png' },
        { src: '/icons/xie-512.png', sizes: '512x512', type: 'image/png' },
      ],
    },
    workbox: { globPatterns: ['**/*.{js,css,html,svg,png}'], navigateFallback: 'index.html', cleanupOutdatedCaches: true, clientsClaim: true },
  })],
  test: { environment: 'jsdom', setupFiles: ['./tests/setup.ts'], exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**', '**/browser-storage/**'] },
  }
})
