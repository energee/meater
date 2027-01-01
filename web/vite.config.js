import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: '/meater/',
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [react(), tailwindcss(), VitePWA({
    manifest: false,
    injectRegister: 'script',
    workbox: {
      cacheId: 'ember-meater',
      skipWaiting: true,
      clientsClaim: true,
      navigateFallback: '/meater/index.html',
      navigateFallbackDenylist: [/\/meater\/(?:llms\.txt|ai\.json)$/],
      globPatterns: ['**/*.{html,js,css,png,woff2,webmanifest}', 'llms.txt', 'ai.json'],
    },
  })],
})
