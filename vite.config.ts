import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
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
  test: { environment: 'jsdom', setupFiles: ['./tests/setup.ts'], exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'] },
})
