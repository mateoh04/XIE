import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests/browser-storage',
  use: { baseURL: 'http://127.0.0.1:4175', channel: process.env.XIE_BROWSER_CHANNEL },
  projects: [
    { name: 'Chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'Móvil', use: { ...devices['Pixel 7'] } },
  ],
  webServer: { command: 'npm run dev -- --host 127.0.0.1 --port 4175 --strictPort', url: 'http://127.0.0.1:4175' },
})
