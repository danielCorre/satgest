import 'dotenv/config';
import path from 'node:path';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', 'yes', 'no'])
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  /** URL pública del frontend (enlaces en correos, QR, CORS). Con GitHub Pages incluye la ruta del repositorio. */
  APP_URL: z
    .string()
    .url()
    .default('http://localhost:5173')
    .transform((v) => v.replace(/\/+$/, '')),
  /**
   * Orígenes adicionales autorizados a llamar a la API desde el navegador (separados por comas).
   * El origen de APP_URL se autoriza siempre.
   */
  CORS_ORIGINS: z.string().default(''),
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

  SCHEDULER_ENABLED: bool.default(true),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

// Una variable vacía (frecuente en paneles de alojamiento y plantillas .env) cuenta como no definida.
const parsed = schema.safeParse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== '')));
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
  /** Orígenes del navegador que pueden usar la API (la web en GitHub Pages, por ejemplo). */
  corsOrigins: [...new Set([new URL(parsed.data.APP_URL).origin, ...parsed.data.CORS_ORIGINS.split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)])],
  storageDir: path.resolve(parsed.data.STORAGE_DIR),
  backupDir: path.resolve(parsed.data.BACKUP_DIR),
  smtpConfigured: Boolean(parsed.data.SMTP_HOST && parsed.data.SMTP_FROM),
  whatsappConfigured: Boolean(parsed.data.WHATSAPP_TOKEN && parsed.data.WHATSAPP_PHONE_NUMBER_ID),
};

export type Env = typeof env;
