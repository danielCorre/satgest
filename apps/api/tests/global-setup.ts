import { execFileSync } from 'node:child_process';
import { TEST_DATABASE_URL, TEST_ENV } from './test-env.js';

/**
 * Prepara la base de datos de pruebas sin borrar nada: aplica las migraciones pendientes
 * y carga los datos iniciales (el seed es idempotente). Las pruebas crean sus propios datos
 * con identificadores únicos, por lo que pueden ejecutarse repetidamente sobre la misma base.
 * Para empezar desde cero, elimine y vuelva a crear la base de datos de pruebas manualmente.
 */
export default function setup() {
  const dbName = new URL(TEST_DATABASE_URL).pathname.slice(1);
  if (!/test/i.test(dbName)) {
    throw new Error(`Por seguridad, las pruebas solo se ejecutan contra una base de datos cuyo nombre contenga "test" (recibido: "${dbName}").`);
  }
  const env = { ...process.env, ...TEST_ENV };
  const run = (args: string[]) => {
    try {
      execFileSync('npx', args, { env, stdio: 'pipe' });
    } catch (e) {
      const err = e as { stdout?: Buffer; stderr?: Buffer };
      throw new Error(`${args.join(' ')} falló:\n${err.stdout?.toString() ?? ''}${err.stderr?.toString() ?? ''}`);
    }
  };
  run(['prisma', 'migrate', 'deploy']);
  run(['tsx', 'prisma/seed.ts']);
}
