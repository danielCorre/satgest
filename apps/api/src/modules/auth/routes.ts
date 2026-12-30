import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { audit } from '../../lib/audit.js';
import { randomToken, sha256 } from '../../lib/crypto.js';
import { badRequest, forbidden, HttpError, unauthorized } from '../../lib/errors.js';
import { body, clientIp, param, userAgent } from '../../lib/http.js';
import { hashPassword, passwordSchema, verifyPassword } from '../../lib/password.js';
import { ROLE_LABELS, ROLE_PERMISSIONS } from '../../lib/permissions.js';
import { prisma } from '../../lib/prisma.js';
import { requireAuth, SESSION_COOKIE, sessionCookieOptions } from '../../middleware/auth.js';
import { loginLimiter, passwordResetLimiter } from '../../middleware/rate-limit.js';
import { notifyUserByEmail } from '../notifications/service.js';
import type { User } from '../../generated/prisma/client.js';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;

export function serializeUser(user: User) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone,
    role: user.role,
    roleLabel: ROLE_LABELS[user.role],
    branchId: user.branchId,
    departmentId: user.departmentId,
    clientId: user.clientId,
    mustChangePassword: user.mustChangePassword,
    permissions: ROLE_PERMISSIONS[user.role],
  };
}

async function startSession(req: Request, res: Response, user: User) {
  const token = randomToken(32);
  const csrfToken = randomToken(24);
  await prisma.session.create({
    data: {
      tokenHash: sha256(token),
      csrfToken,
      userId: user.id,
      ip: clientIp(req),
      userAgent: userAgent(req),
      expiresAt: new Date(Date.now() + env.SESSION_ABSOLUTE_HOURS * 3600_000),
    },
  });
  // Modo token: la web está en otro dominio y guardará el token para enviarlo en Authorization.
  if (req.get('x-auth-mode') === 'token') return { csrfToken, token };
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
  return { csrfToken, token: undefined };
}

/** Crea un token de un solo uso (activación de cuenta o restablecimiento) y devuelve el enlace. */
export async function createUserToken(userId: string, purpose: 'ACTIVACION' | 'RESTABLECER') {
  const token = randomToken(32);
  const hours = purpose === 'ACTIVACION' ? 24 * 7 : 1;
  await prisma.userToken.updateMany({ where: { userId, purpose, usedAt: null }, data: { usedAt: new Date() } });
  await prisma.userToken.create({ data: { userId, purpose, tokenHash: sha256(token), expiresAt: new Date(Date.now() + hours * 3600_000) } });
  return `${env.APP_URL}/${purpose === 'ACTIVACION' ? 'activar' : 'restablecer'}/${token}`;
}

export const authRouter = Router();

authRouter.post('/login', loginLimiter, async (req, res) => {
  const { email, password } = body(req, z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) }));
  const user = await prisma.user.findUnique({ where: { email } });

  if (user?.lockedUntil && user.lockedUntil > new Date()) {
    const until = user.lockedUntil.toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' });
    throw new HttpError(423, `Cuenta bloqueada temporalmente por intentos fallidos. Inténtelo de nuevo a las ${until}.`, 'LOCKED');
  }

  const ok = await verifyPassword(user?.passwordHash, password);
  if (!ok || !user) {
    if (user) {
      const failed = user.failedLoginCount + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : undefined },
      });
      await audit(req, { action: lock ? 'LOGIN_BLOQUEO' : 'LOGIN_FALLIDO', entity: 'User', entityId: user.id, summary: email });
    } else {
      await audit(req, { action: 'LOGIN_FALLIDO', entity: 'User', summary: `Usuario inexistente: ${email}` });
    }
    throw unauthorized('Correo electrónico o contraseña incorrectos');
  }
  if (!user.active) throw forbidden('El usuario está desactivado. Contacte con el administrador.');

  const updated = await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
  const { csrfToken, token } = await startSession(req, res, updated);
  await audit(req, { action: 'LOGIN', entity: 'User', entityId: user.id, actor: updated });
  res.json({ user: serializeUser(updated), csrfToken, ...(token ? { token } : {}) });
});

authRouter.post('/logout', async (req, res) => {
  if (req.auth) {
    await prisma.session.update({ where: { id: req.auth.session.id }, data: { revokedAt: new Date() } });
    await audit(req, { action: 'LOGOUT', entity: 'User', entityId: req.auth.user.id });
  }
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: serializeUser(req.auth!.user), csrfToken: req.auth!.session.csrfToken });
});

authRouter.post('/password', requireAuth, async (req, res) => {
  const data = body(req, z.object({ currentPassword: z.string().max(200), newPassword: passwordSchema }));
  const user = req.auth!.user;
  if (!(await verifyPassword(user.passwordHash, data.currentPassword))) throw badRequest('La contraseña actual no es correcta');
  if (data.currentPassword === data.newPassword) throw badRequest('La nueva contraseña debe ser distinta de la actual');
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: await hashPassword(data.newPassword), passwordChangedAt: new Date(), mustChangePassword: false },
  });
  // Cierra el resto de sesiones abiertas.
  await prisma.session.updateMany({ where: { userId: user.id, id: { not: req.auth!.session.id }, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: 'CAMBIO_CONTRASENA', entity: 'User', entityId: user.id });
  res.json({ ok: true });
});

authRouter.patch('/profile', requireAuth, async (req, res) => {
  const data = body(req, z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().max(30).nullable().optional() }));
  const user = await prisma.user.update({ where: { id: req.auth!.user.id }, data });
  res.json({ user: serializeUser(user) });
});

authRouter.get('/sessions', requireAuth, async (req, res) => {
  const sessions = await prisma.session.findMany({
    where: { userId: req.auth!.user.id, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastActivityAt: 'desc' },
    select: { id: true, ip: true, userAgent: true, createdAt: true, lastActivityAt: true },
  });
  res.json(sessions.map((s) => ({ ...s, current: s.id === req.auth!.session.id })));
});

authRouter.delete('/sessions/:id', requireAuth, async (req, res) => {
  await prisma.session.updateMany({ where: { id: param(req, 'id'), userId: req.auth!.user.id }, data: { revokedAt: new Date() } });
  res.json({ ok: true });
});

authRouter.post('/forgot-password', passwordResetLimiter, async (req, res) => {
  const { email } = body(req, z.object({ email: z.string().trim().toLowerCase().email('Correo no válido') }));
  const user = await prisma.user.findUnique({ where: { email } });
  if (user?.active && user.passwordHash) {
    const link = await createUserToken(user.id, 'RESTABLECER');
    await notifyUserByEmail('RESTABLECER_CONTRASENA', user, link);
    await audit(null, { action: 'SOLICITUD_RESTABLECER', entity: 'User', entityId: user.id });
  }
  // Misma respuesta exista o no el usuario (no se revela información).
  res.json({ ok: true, message: 'Si el correo corresponde a una cuenta activa, recibirá un enlace para restablecer la contraseña.' });
});

async function findValidToken(token: string) {
  const record = await prisma.userToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
  if (!record || record.usedAt || record.expiresAt < new Date() || !record.user.active) {
    throw badRequest('El enlace no es válido o ha caducado. Solicite uno nuevo.');
  }
  return record;
}

authRouter.get('/token/:token', passwordResetLimiter, async (req, res) => {
  const record = await findValidToken(param(req, 'token'));
  res.json({ purpose: record.purpose, name: record.user.name, email: record.user.email });
});

authRouter.post('/reset-password', passwordResetLimiter, async (req, res) => {
  const data = body(req, z.object({ token: z.string().min(10).max(200), password: passwordSchema, acceptPrivacy: z.boolean().optional() }));
  const record = await findValidToken(data.token);
  if (record.purpose === 'ACTIVACION' && record.user.role === 'CLIENTE' && !data.acceptPrivacy) {
    throw badRequest('Debe aceptar la política de privacidad para activar su cuenta');
  }
  await prisma.$transaction([
    prisma.user.update({
      where: { id: record.userId },
      data: { passwordHash: await hashPassword(data.password), passwordChangedAt: new Date(), mustChangePassword: false, failedLoginCount: 0, lockedUntil: null },
    }),
    prisma.userToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.session.updateMany({ where: { userId: record.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ...(record.purpose === 'ACTIVACION' && record.user.clientId
      ? [prisma.client.update({ where: { id: record.user.clientId }, data: { privacyAcceptedAt: new Date() } })]
      : []),
  ]);
  await audit(null, { action: record.purpose === 'ACTIVACION' ? 'ACTIVACION_CUENTA' : 'RESTABLECER_CONTRASENA', entity: 'User', entityId: record.userId });
  res.json({ ok: true });
});
