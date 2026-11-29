import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const installedStockfish = JSON.parse(
  readFileSync(new URL('./node_modules/stockfish/package.json', import.meta.url), 'utf8'),
) as { version: string }

// https://vite.dev/config/
export default defineConfig({
  define: {
    __STOCKFISH_VERSION__: JSON.stringify(installedStockfish.version),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['openings.svg', 'openings-180.png'],
      manifest: {
        name: 'Chess Openings Trainer',
        short_name: 'Openings',
        description: 'Opening preparation and training app',
        theme_color: '#0f172a',
        background_color: '#eef2f7',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: '/openings.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          { src: '/openings-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/openings-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,wasm,png}'],
        maximumFileSizeToCacheInBytes: 30 * 1024 * 1024,
      },
    }),
  ],
})
