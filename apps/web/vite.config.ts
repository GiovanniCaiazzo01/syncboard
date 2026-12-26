import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const server = process.env['SERVER_URL'] ?? 'http://127.0.0.1:8787';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // The user decides when to reload: an open editor must not vanish.
      registerType: 'prompt',
      manifest: {
        name: 'Syncboard',
        short_name: 'Syncboard',
        description: 'Documents and tasks for engineering teams, online or not.',
        display: 'standalone',
        start_url: '/',
        background_color: '#f4f5f2',
        theme_color: '#f4f5f2',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/sync/, /^\/healthz/],
      },
    }),
  ],
  server: { proxy: { '/api': server, '/sync': { target: server, ws: true } } },
  // Inlined fonts would need a looser content security policy.
  build: { target: 'es2023', assetsInlineLimit: 0 },
});
