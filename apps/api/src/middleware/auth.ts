import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { safeEqual, sha256 } from '../lib/crypto.js';
import { forbidden, unauthorized } from '../lib/errors.js';
import { hasPermission, ROLE_PERMISSIONS, STAFF_ROLES, type Permission } from '../lib/permissions.js';
import { prisma } from '../lib/prisma.js';
import type { Session, User } from '../generated/prisma/client.js';

export interface AuthContext {
  user: User;
  session: Session;
  permissions: readonly Permission[];
  /** La sesión llegó en la cabecera Authorization (no la envía el navegador por su cuenta: no hay riesgo CSRF). */
  viaHeader?: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export const SESSION_COOKIE = 'satgest_sid';

export const sessionCookieOptions = () => ({
  httpOnly: true,
  sameSite: 'lax' as const,
  // Secure siempre que la aplicación se publique por HTTPS (APP_URL). Por HTTP el navegador no guardaría la cookie.
  secure: env.https,
  path: '/',
  maxAge: env.SESSION_ABSOLUTE_HOURS * 3600 * 1000,
});

const TOUCH_INTERVAL_MS = 60_000;

/** Token de sesión enviado en «Authorization: Bearer …» (web publicada en otro dominio, p. ej. GitHub Pages). */
function bearerToken(req: Request): string | null {
  const h = req.get('authorization');
  const m = h ? /^Bearer\s+([\w-]{20,200})$/i.exec(h) : null;
  return m ? m[1]! : null;
}

/**
 * Carga la sesión a partir de la cookie o de la cabecera Authorization (si existe y es válida).
 * La cookie se usa cuando la web y la API comparten sitio; la cabecera, cuando la web está en
 * otro dominio y el navegador bloquearía la cookie por ser de terceros.
 */
export async function loadSession(req: Request, res: Response, next: NextFunction) {
  const bearer = bearerToken(req);
  const token = bearer ?? req.cookies?.[SESSION_COOKIE];
  if (!token || typeof token !== 'string') return next();

  const session = await prisma.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  const now = Date.now();
  const idleLimit = env.SESSION_IDLE_MINUTES * 60_000;
  if (
    !session ||
    session.revokedAt ||
    session.expiresAt.getTime() < now ||
    now - session.lastActivityAt.getTime() > idleLimit ||
    !session.user.active
  ) {
    if (!bearer) res.clearCookie(SESSION_COOKIE, { path: '/' });
    return next();
  }

  if (now - session.lastActivityAt.getTime() > TOUCH_INTERVAL_MS) {
    await prisma.session.update({ where: { id: session.id }, data: { lastActivityAt: new Date(now) } });
  }

  const { user, ...sessionData } = session;
  req.auth = { user, session: sessionData as Session, permissions: ROLE_PERMISSIONS[user.role], viaHeader: !!bearer };
  next();
}

/** Protección CSRF: toda petición que modifica datos con sesión debe enviar X-CSRF-Token. */
export function csrfProtection(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !req.auth || req.auth.viaHeader) return next();
  const header = req.get('x-csrf-token');
  if (!header || !safeEqual(header, req.auth.session.csrfToken)) {
    return next(forbidden('Token CSRF no válido. Recargue la página.'));
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(unauthorized());
  if (req.auth.user.mustChangePassword && !req.path.startsWith('/password') && req.method !== 'GET') {
    return next(forbidden('Debe cambiar su contraseña antes de continuar'));
  }
  next();
}

/** Solo personal interno (no clientes del portal). */
export function requireStaff(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(unauthorized());
  if (!STAFF_ROLES.includes(req.auth.user.role)) return next(forbidden());
  next();
}

export function requireClient(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(unauthorized());
  if (req.auth.user.role !== 'CLIENTE' || !req.auth.user.clientId) return next(forbidden());
  next();
}

/** Requiere al menos uno de los permisos indicados. */
export const requirePermission =
  (...perms: Permission[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) return next(unauthorized());
    if (!perms.some((p) => hasPermission(req.auth!.user.role, p))) return next(forbidden());
    next();
  };

export const can = (req: Request, perm: Permission) => !!req.auth && hasPermission(req.auth.user.role, perm);

export const currentUser = (req: Request) => {
  if (!req.auth) throw unauthorized();
  return req.auth.user;
};
