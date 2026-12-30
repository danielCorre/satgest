import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Publicación estática (GitHub Pages) con la API en otro servidor:
 * - VITE_API_URL: dirección de la API (https://satgest-api.ejemplo.org). Vacía = misma web.
 * - VITE_BASE: ruta donde se sirve la web (/satgest/ en https://usuario.github.io/satgest/).
 *
 * El plugin añade una política de seguridad de contenidos (la sesión se guarda en el navegador,
 * así que solo se permite ejecutar los scripts propios) y crea 404.html para que GitHub Pages
 * devuelva la aplicación en cualquier ruta (/tickets/123, /entrada/…).
 */
function staticHosting(apiUrl: string): Plugin {
  const apiOrigin = apiUrl ? new URL(apiUrl).origin : '';
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${apiOrigin}`.trim(),
    `connect-src 'self' ${apiOrigin}`.trim(),
    "font-src 'self' data:",
    "object-src 'self' blob:",
    "frame-src 'self' blob:",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  return {
    name: 'satgest-static-hosting',
    apply: 'build',
    transformIndexHtml: (html) => (apiOrigin ? html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`) : html),
    writeBundle(opts) {
      const dir = opts.dir ?? 'dist';
      copyFileSync(path.join(dir, 'index.html'), path.join(dir, '404.html'));
    },
  };
}

// En desarrollo, /api se redirige al backend (apps/api). En producción, el backend puede servir
// este build (SERVE_WEB=true), colocarse ambos tras un proxy inverso o publicarse la web aparte.
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  const base = env.VITE_BASE ? `/${env.VITE_BASE.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/') : '/';
  return {
    base,
    plugins: [react(), tailwindcss(), staticHosting((env.VITE_API_URL ?? '').trim())],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: {
      port: 5173,
      proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:4000', changeOrigin: false } },
    },
    preview: { port: 5173, proxy: { '/api': { target: process.env.API_URL ?? 'http://localhost:4000' } } },
    build: { outDir: 'dist', sourcemap: false, chunkSizeWarningLimit: 1200 },
  };
});
