import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { Router } from 'express';
import helmet from 'helmet';
import { env } from './config/env.js';
import { cors } from './middleware/cors.js';
import { prisma } from './lib/prisma.js';
import { csrfProtection, loadSession, requireAuth, requireStaff } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { apiLimiter } from './middleware/rate-limit.js';
import { auditRouter } from './modules/audit/routes.js';
import { authRouter } from './modules/auth/routes.js';
import { backupsRouter } from './modules/backups/routes.js';
import { clientsRouter } from './modules/clients/routes.js';
import { communicationsRouter, notificationsRouter } from './modules/notifications/routes.js';
import { dashboardRouter } from './modules/dashboard/routes.js';
import { devicesRouter } from './modules/devices/routes.js';
import { filesRouter } from './modules/files/routes.js';
import { intakeLinksRouter, publicIntakeRouter } from './modules/intake/routes.js';
import { portalRouter } from './modules/portal/routes.js';
import { publicRouter } from './modules/public/routes.js';
import { quotesRouter } from './modules/quotes/routes.js';
import { reportsRouter } from './modules/reports/routes.js';
import { searchRouter } from './modules/search/routes.js';
import { settingsRouter } from './modules/settings/routes.js';
import { technicalRouter, workshopRouter } from './modules/technical/routes.js';
import { ticketsRouter } from './modules/tickets/routes.js';
import { usersRouter } from './modules/users/routes.js';
import { warrantiesRouter } from './modules/warranties/routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          connectSrc: ["'self'"],
          frameSrc: ["'self'", 'blob:'],
          objectSrc: ["'none'"],
          frameAncestors: ["'self'"],
          // Solo con HTTPS: por HTTP (red local) impediría cargar la propia aplicación.
          upgradeInsecureRequests: env.https ? [] : null,
        },
      },
      strictTransportSecurity: env.https,
      crossOriginOpenerPolicy: env.https,
      crossOriginEmbedderPolicy: false,
      // Si la web se publica aparte (GitHub Pages), el logotipo público debe poder mostrarse desde allí.
      crossOriginResourcePolicy: { policy: env.SERVE_WEB ? 'same-origin' : 'cross-origin' },
    }),
  );
  app.use(cors);
  app.use(express.json({ limit: '4mb' }));
  app.use(cookieParser());

  const api = Router();
  api.use(apiLimiter);
  api.use(loadSession);
  api.use(csrfProtection);

  api.get('/health', async (_req, res) => {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  // Rutas sin sesión obligatoria
  api.use('/auth', authRouter);
  api.use('/public/intake', publicIntakeRouter);
  api.use('/public', publicRouter);
  // Archivos: comprueban permisos tanto para personal como para clientes
  api.use('/files', requireAuth, filesRouter);
  // Avisos internos (personal y clientes)
  api.use('/notifications', requireAuth, notificationsRouter);
  // Portal del cliente
  api.use('/portal', requireAuth, portalRouter);

  // Área de personal
  const staff = Router();
  staff.use(requireAuth, requireStaff);
  staff.use('/users', usersRouter);
  staff.use('/settings', settingsRouter);
  staff.use('/clients', clientsRouter);
  staff.use('/devices', devicesRouter);
  staff.use('/tickets', ticketsRouter);
  staff.use('/tickets', technicalRouter);
  staff.use('/workshop', workshopRouter);
  staff.use('/quotes', quotesRouter);
  staff.use('/warranties', warrantiesRouter);
  staff.use('/intake-links', intakeLinksRouter);
  staff.use('/communications', communicationsRouter);
  staff.use('/dashboard', dashboardRouter);
  staff.use('/reports', reportsRouter);
  staff.use('/search', searchRouter);
  staff.use('/audit', auditRouter);
  staff.use('/backups', backupsRouter);
  api.use(staff);

  api.use(notFoundHandler);
  app.use('/api', api);

  // Frontend compilado (opcional, despliegue en un único servicio)
  if (env.SERVE_WEB) {
    const dist = path.resolve(env.WEB_DIST_DIR);
    if (fs.existsSync(path.join(dist, 'index.html'))) {
      app.use(express.static(dist, { index: false, maxAge: '1h' }));
      app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
    }
  }

  app.use(errorHandler);
  return app;
}
