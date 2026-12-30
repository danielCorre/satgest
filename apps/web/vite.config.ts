import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { copyFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Aplicación estática (GitHub Pages) que trabaja directamente con Firebase (Authentication y
 * Firestore). No hay servidor propio.
 *
 * - VITE_BASE: ruta donde se sirve la web (/satgest/ en https://usuario.github.io/satgest/).
 * - `vite --mode emulator` usa los emuladores locales de Firebase (apps/web/.env.emulator).
 *
 * El plugin añade una política de seguridad de contenidos (solo se ejecutan los scripts propios y
 * solo se conecta con Firebase) y crea 404.html para que GitHub Pages devuelva la aplicación en
 * cualquier ruta (/tickets/123, /entrada/…).
 */
function staticHosting(emulator: boolean): Plugin {
  const firebase = [
    'https://firestore.googleapis.com',
    'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com',
    ...(emulator ? ['http://127.0.0.1:9099', 'http://127.0.0.1:8085', 'http://localhost:9099', 'http://localhost:8085'] : []),
  ].join(' ');
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    `connect-src 'self' ${firebase}`,
    "font-src 'self' data:",
    "object-src 'self' blob:",
    "frame-src 'self' blob: https://*.firebaseapp.com",
    "worker-src 'self' blob:",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
  return {
    name: 'satgest-static-hosting',
    apply: 'build',
    transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`),
    writeBundle(opts) {
      const dir = opts.dir ?? 'dist';
      copyFileSync(path.join(dir, 'index.html'), path.join(dir, '404.html'));
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  const base = env.VITE_BASE ? `/${env.VITE_BASE.replace(/^\/+|\/+$/g, '')}/`.replace(/^\/\/$/, '/') : '/';
  return {
    base,
    plugins: [react(), tailwindcss(), staticHosting(env.VITE_FIREBASE_EMULATOR === 'true')],
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 5173 },
    preview: { port: 5173 },
    build: {
      outDir: 'dist',
      sourcemap: false,
      chunkSizeWarningLimit: 1600,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) return 'firebase';
            if (id.includes('node_modules/pdfkit') || id.includes('node_modules/fontkit') || id.includes('node_modules/qrcode')) return 'pdf';
            if (id.includes('node_modules/exceljs')) return 'excel';
          },
        },
      },
    },
  };
});
