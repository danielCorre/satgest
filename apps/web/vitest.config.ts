import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** Pruebas del backend contra los emuladores de Firebase (npm test en la raíz los arranca). */
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
