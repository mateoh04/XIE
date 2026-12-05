import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { loadEnv } from 'vite'
import { publicSupabaseConfig } from './src/infrastructure/public-config'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  for (const [name, value] of Object.entries(env)) {
    if (/SERVICE.?ROLE|SECRET/i.test(name) || /^sb_secret_/i.test(value.trim())) {
      throw new Error('Las variables VITE_ son públicas. Retira las credenciales privadas antes de compilar.')
    }
    const payload = value.trim().split('.')[1]
    if (payload && Buffer.from(payload, 'base64url').toString().includes('"service_role"')) {
      throw new Error('Las variables VITE_ no admiten claves service_role.')
    }
    if (name !== 'VITE_SUPABASE_URL' && name !== 'VITE_SUPABASE_PUBLISHABLE_KEY') {
      throw new Error('El frontend solo admite las dos variables públicas de Supabase.')
    }
  }
  const url = env.VITE_SUPABASE_URL
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY
  if ((url?.trim() || key?.trim()) && !publicSupabaseConfig(url, key?.trim() || 'sb_publishable_placeholder')) {
    throw new Error('Configura una URL de Supabase válida y una clave pública.')
  }
  return {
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
