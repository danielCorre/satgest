/**
 * Entorno de las pruebas de integración. Usa una base de datos PostgreSQL propia, cuyo nombre
 * debe contener «test»: TEST_DATABASE_URL o, si no se indica, la de DATABASE_URL (apps/api/.env)
 * con el sufijo «_test» (p. ej. satgest → satgest_test). Las pruebas no borran datos: aplican
 * las migraciones y el seed, y crean sus propios registros con identificadores únicos.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'dotenv';

function testDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const envFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env');
  const base = process.env.DATABASE_URL ?? (fs.existsSync(envFile) ? parse(fs.readFileSync(envFile)).DATABASE_URL : undefined);
  if (!base) throw new Error('Defina TEST_DATABASE_URL (o DATABASE_URL en apps/api/.env) para ejecutar las pruebas.');
  const url = new URL(base);
  const db = url.pathname.replace(/^\//, '');
  // Dentro de los procesos de prueba DATABASE_URL ya apunta a la base de pruebas.
  if (!/test/i.test(db)) url.pathname = `/${db}_test`;
  return url.toString();
}

export const TEST_DATABASE_URL = testDatabaseUrl();

const tmp = path.join(os.tmpdir(), 'satgest-test');

export const ADMIN = { email: 'admin@test.local', password: 'AdminTest12345' };

export const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  DATABASE_URL: TEST_DATABASE_URL,
  DATA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  APP_URL: 'http://localhost:5173',
  STORAGE_DRIVER: 'local',
  STORAGE_DIR: path.join(tmp, 'storage'),
  BACKUP_DIR: path.join(tmp, 'backups'),
  SCHEDULER_ENABLED: 'false',
  LOG_LEVEL: 'silent',
  // Integraciones sin configurar: los envíos quedan registrados como NO_CONFIGURADO.
  SMTP_HOST: '',
  SMTP_FROM: '',
  WHATSAPP_TOKEN: '',
  WHATSAPP_PHONE_NUMBER_ID: '',
  VERIFACTU_CERT_PATH: '',
  SEED_ADMIN_EMAIL: ADMIN.email,
  SEED_ADMIN_PASSWORD: ADMIN.password,
  SEED_COMPANY_NAME: 'SAT Pruebas',
  SEED_COMPANY_LEGAL_NAME: 'SAT Pruebas S.L.',
  SEED_COMPANY_TAX_ID: 'B12345674',
};
