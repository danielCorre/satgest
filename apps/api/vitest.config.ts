import { defineConfig } from 'vitest/config';
import { TEST_ENV } from './tests/test-env.js';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['./tests/global-setup.ts'],
    env: TEST_ENV,
    // Todas las pruebas comparten una base de datos: se ejecutan los archivos en serie.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
