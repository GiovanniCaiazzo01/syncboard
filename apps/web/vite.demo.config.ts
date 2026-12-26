import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The demo on its own, for static hosting under any path.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  build: { target: 'es2023', outDir: 'dist-demo', rolldownOptions: { input: 'demo.html' } },
});
