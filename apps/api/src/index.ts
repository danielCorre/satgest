import { createApp } from './app.js';
import { env } from './config/env.js';
import { startScheduler } from './jobs/scheduler.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { ensureDefaultTemplates } from './modules/notifications/service.js';

const app = createApp();
const server = app.listen(env.PORT, () => {
  logger.info(`SATGest API escuchando en http://localhost:${env.PORT} (${env.NODE_ENV})`);
  if (env.isProd && !env.https) {
    logger.warn(`APP_URL (${env.APP_URL}) no usa HTTPS: las credenciales y los datos viajan sin cifrar. Publique la aplicación tras un proxy con TLS.`);
  }
});

ensureDefaultTemplates().catch((err) => logger.error({ err }, 'No se pudieron crear las plantillas por defecto'));

const stopScheduler = env.SCHEDULER_ENABLED ? startScheduler() : () => undefined;

async function shutdown(signal: string) {
  logger.info(`${signal} recibido, cerrando...`);
  stopScheduler();
  server.close();
  await prisma.$disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
