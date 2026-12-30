import { Router } from 'express';
import { z } from 'zod';
import { audit, diff } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { body, optStr, pageArgs, paged, paginationSchema, param, query } from '../../lib/http.js';
import { hashPassword, passwordSchema } from '../../lib/password.js';
import { ROLE_LABELS, STAFF_ROLES } from '../../lib/permissions.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, requireStaff } from '../../middleware/auth.js';
import type { Prisma } from '../../generated/prisma/client.js';

export const usersRouter = Router();

const staffRole = z.enum(['ADMIN', 'RECEPCION', 'TECNICO', 'RESPONSABLE_TECNICO']);

const publicUser = {
  id: true,
  email: true,
  name: true,
  phone: true,
  role: true,
  active: true,
  branchId: true,
  departmentId: true,
  clientId: true,
  hourlyRate: true,
  color: true,
  lastLoginAt: true,
  lockedUntil: true,
  mustChangePassword: true,
  createdAt: true,
  branch: { select: { id: true, name: true } },
  department: { select: { id: true, name: true } },
  client: { select: { id: true, name: true, code: true } },
} satisfies Prisma.UserSelect;

/** Técnicos activos (para asignaciones, agenda y filtros). Disponible para todo el personal. */
usersRouter.get('/technicians', requireStaff, async (_req, res) => {
  const users = await prisma.user.findMany({
    where: { active: true, role: { in: ['TECNICO', 'RESPONSABLE_TECNICO'] } },
    select: { id: true, name: true, role: true, color: true, branchId: true, departmentId: true },
    orderBy: { name: 'asc' },
  });
  res.json(users);
});

/** Personal activo (selectores). */
usersRouter.get('/staff', requireStaff, async (_req, res) => {
  const users = await prisma.user.findMany({
    where: { active: true, role: { in: STAFF_ROLES } },
    select: { id: true, name: true, role: true, color: true },
    orderBy: { name: 'asc' },
  });
  res.json(users);
});

usersRouter.use(requirePermission('users.manage'));

usersRouter.get('/', async (req, res) => {
  const q = query(
    req,
    paginationSchema.extend({
      role: z.enum(['ADMIN', 'RECEPCION', 'TECNICO', 'RESPONSABLE_TECNICO', 'CLIENTE']).optional(),
      active: z.enum(['true', 'false']).optional(),
      scope: z.enum(['staff', 'clients']).default('staff'),
    }),
  );
  const where: Prisma.UserWhereInput = {
    role: q.role ?? (q.scope === 'staff' ? { in: STAFF_ROLES } : 'CLIENTE'),
    active: q.active ? q.active === 'true' : undefined,
    OR: q.q ? [{ name: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }] : undefined,
  };
  const [items, total] = await Promise.all([
    prisma.user.findMany({ where, select: publicUser, orderBy: { name: 'asc' }, ...pageArgs(q) }),
    prisma.user.count({ where }),
  ]);
  res.json(paged(items.map((u) => ({ ...u, roleLabel: ROLE_LABELS[u.role] })), total, q));
});

const userInput = z.object({
  email: z.string().trim().toLowerCase().email('Correo no válido').max(200),
  name: z.string().trim().min(2, 'Nombre obligatorio').max(120),
  phone: optStr(30),
  role: staffRole,
  branchId: optStr(40),
  departmentId: optStr(40),
  hourlyRate: z.coerce.number().min(0).max(10000).nullable().optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
});

usersRouter.post('/', async (req, res) => {
  const data = body(req, userInput.extend({ password: passwordSchema }));
  const { password, ...rest } = data;
  const user = await prisma.user.create({
    data: { ...rest, passwordHash: await hashPassword(password), mustChangePassword: true },
    select: publicUser,
  });
  await audit(req, { action: 'CREAR', entity: 'User', entityId: user.id, summary: `${user.name} (${ROLE_LABELS[user.role]})` });
  res.status(201).json(user);
});

usersRouter.get('/:id', async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: param(req, 'id') }, select: publicUser });
  if (!user) throw notFound('Usuario');
  const sessions = await prisma.session.findMany({
    where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, ip: true, userAgent: true, createdAt: true, lastActivityAt: true },
    orderBy: { lastActivityAt: 'desc' },
  });
  res.json({ ...user, roleLabel: ROLE_LABELS[user.role], sessions });
});

async function ensureNotLastAdmin(userId: string) {
  const admins = await prisma.user.count({ where: { role: 'ADMIN', active: true, id: { not: userId } } });
  if (admins === 0) throw conflict('Debe existir al menos un administrador activo');
}

usersRouter.patch('/:id', async (req, res) => {
  const id = param(req, 'id');
  const data = body(req, userInput.partial().extend({ active: z.boolean().optional() }));
  const before = await prisma.user.findUnique({ where: { id } });
  if (!before) throw notFound('Usuario');
  if (before.role === 'CLIENTE' && data.role) throw badRequest('Los usuarios del portal no pueden cambiar de rol');
  if (before.role === 'ADMIN' && ((data.role && data.role !== 'ADMIN') || data.active === false)) await ensureNotLastAdmin(id);
  if (id === req.auth!.user.id && data.active === false) throw badRequest('No puede desactivar su propio usuario');

  const user = await prisma.user.update({ where: { id }, data, select: publicUser });
  if (data.active === false || (data.role && data.role !== before.role)) {
    await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  await audit(req, { action: 'MODIFICAR', entity: 'User', entityId: id, summary: user.name, changes: diff(before, data) });
  res.json(user);
});

usersRouter.post('/:id/reset-password', async (req, res) => {
  const id = param(req, 'id');
  const { password } = body(req, z.object({ password: passwordSchema }));
  await prisma.user.update({
    where: { id },
    data: { passwordHash: await hashPassword(password), mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, passwordChangedAt: new Date() },
  });
  await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: 'RESTABLECER_CONTRASENA', entity: 'User', entityId: id });
  res.json({ ok: true });
});

usersRouter.post('/:id/unlock', async (req, res) => {
  const id = param(req, 'id');
  await prisma.user.update({ where: { id }, data: { failedLoginCount: 0, lockedUntil: null } });
  await audit(req, { action: 'DESBLOQUEAR', entity: 'User', entityId: id });
  res.json({ ok: true });
});

usersRouter.delete('/:id/sessions', async (req, res) => {
  const id = param(req, 'id');
  const r = await prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: 'CERRAR_SESIONES', entity: 'User', entityId: id, summary: `${r.count} sesiones` });
  res.json({ ok: true, revoked: r.count });
});
