import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// En desarrollo, /api se redirige al backend (apps/api). En producción, el backend
// puede servir este build (SERVE_WEB=true) o colocarse ambos tras un proxy inverso.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:4000', changeOrigin: false } },
  },
  preview: { port: 5173, proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:4000' } } },
  build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1200 },
});
