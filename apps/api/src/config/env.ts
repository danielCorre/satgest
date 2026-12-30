import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  /** URL pública del frontend (enlaces en correos, QR, CORS). */
  APP_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_URL: z.string().min(1),
  /** Clave AES-256 en base64 (32 bytes) para cifrar datos especialmente sensibles. */
  DATA_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'DATA_ENCRYPTION_KEY debe ser 32 bytes en base64'),
  SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(120),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().int().positive().default(12),
  TRUST_PROXY: z.string().optional(),
  SERVE_WEB: bool.default(false),
  WEB_DIST_DIR: z.string().default('../web/dist'),

  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_DIR: z.string().default('./storage'),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  BACKUP_DIR: z.string().default('./backups'),
  PG_DUMP_PATH: z.string().default('pg_dump'),

  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().optional(),
  SMTP_SECURE: bool.optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  SMTP_FROM: z.string().optional(),

  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_API_VERSION: z.string().default('v21.0'),
  WHATSAPP_DEFAULT_COUNTRY_CODE: z.string().default('34'),

  VERIFACTU_ENVIRONMENT: z.enum(['pruebas', 'produccion']).default('pruebas'),
  VERIFACTU_CERT_PATH: z.string().optional(),
  VERIFACTU_CERT_PASSWORD: z.string().optional(),
  VERIFACTU_SOFTWARE_NAME: z.string().default('SATGest'),
  VERIFACTU_SOFTWARE_ID: z.string().default('SG'),
  VERIFACTU_SOFTWARE_VERSION: z.string().default('1.0.0'),
  VERIFACTU_INSTALLATION_NUMBER: z.string().default('1'),
  VERIFACTU_PRODUCER_NIF: z.string().optional(),
  VERIFACTU_PRODUCER_NAME: z.string().optional(),

  SCHEDULER_ENABLED: bool.default(true),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Configuración inválida:');
  for (const issue of parsed.error.issues) console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  /** La aplicación se publica por HTTPS: cookies Secure, HSTS y actualización de peticiones inseguras. */
  https: parsed.data.APP_URL.startsWith('https://'),
  storageDir: path.resolve(parsed.data.STORAGE_DIR),
  backupDir: path.resolve(parsed.data.BACKUP_DIR),
  smtpConfigured: Boolean(parsed.data.SMTP_HOST && parsed.data.SMTP_FROM),
  whatsappConfigured: Boolean(parsed.data.WHATSAPP_TOKEN && parsed.data.WHATSAPP_PHONE_NUMBER_ID),
};

export type Env = typeof env;
