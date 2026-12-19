import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const API_URL = process.env.RAWENDOS_API ?? 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'favicon-48.png', 'apple-touch-icon.png', 'theme-init.js'],
      manifest: {
        id: '/',
        name: 'RawendOS',
        short_name: 'RawendOS',
        description: 'Persoonlijk serverpaneel en dagelijkse cockpit',
        lang: 'nl-BE',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'any',
        background_color: '#0b0918',
        theme_color: '#0b0918',
        categories: ['productivity', 'utilities'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // Android: RawendOS in het deelmenu van andere apps. public/share-target.js vangt dit op.
        share_target: {
          action: '/delen/ontvangen',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: { title: 'title', text: 'text', url: 'url', files: [{ name: 'bestanden', accept: ['*/*'] }] },
        },
      },
      workbox: {
        importScripts: ['/share-target.js', '/push.js'],
        navigateFallback: '/index.html',
        // API-verzoeken nooit uit de cache: altijd live gegevens.
        navigateFallbackDenylist: [/^\/api\//, /^\/dav/, /^\/\.well-known\//],
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // Alleen Latijnse lettertypes vooraf bewaren; andere schriften laadt de browser zelf als nodig.
        globIgnores: ['**/*-{cyrillic,cyrillic-ext,greek,greek-ext,vietnamese}-*.woff2'],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': { target: API_URL, changeOrigin: false, xfwd: true, ws: true },
      '/dav': { target: API_URL, changeOrigin: false, xfwd: true },
    },
  },
  build: {
    target: 'es2022',
    sourcemap: 'hidden',
    chunkSizeWarningLimit: 900,
  },
});
