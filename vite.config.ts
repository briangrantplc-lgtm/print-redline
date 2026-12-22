import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',      // the new version waits until src/lib/update.ts says it is safe
      injectRegister: false,
      manifest: {
        name: 'Print Redline',
        short_name: 'Redline',
        description: 'Crew redlining for as-built prints',
        theme_color: '#b00000',
        background_color: '#ffffff',
        display: 'standalone',
        icons: [{ src: 'favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      workbox: { importScripts: ['sw-takeover.js'], globIgnores: ['sw-takeover.js'], maximumFileSizeToCacheInBytes: 8 * 1024 * 1024 },
    }),
  ],
})
