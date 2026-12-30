import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { conflict, notFound } from '../../lib/errors.js';
import { pageArgs, paged, paginationSchema, param, query } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import { dispatchMessage, EVENT_LABELS } from './service.js';
import type { Prisma } from '../../generated/prisma/client.js';

/** Registro de comunicaciones enviadas a clientes (personal). */
export const communicationsRouter = Router();
communicationsRouter.use(requirePermission('communications.view'));

communicationsRouter.get('/messages', async (req, res) => {
  const q = query(
    req,
    paginationSchema.extend({
      status: z.enum(['PENDIENTE', 'ENVIADO', 'ERROR', 'NO_CONFIGURADO']).optional(),
      channel: z.enum(['EMAIL', 'WHATSAPP']).optional(),
      clientId: z.string().optional(),
      ticketId: z.string().optional(),
    }),
  );
  const where: Prisma.OutboundMessageWhereInput = {
    status: q.status,
    channel: q.channel,
    clientId: q.clientId,
    ticketId: q.ticketId,
    OR: q.q ? [{ recipient: { contains: q.q, mode: 'insensitive' } }, { subject: { contains: q.q, mode: 'insensitive' } }, { client: { name: { contains: q.q, mode: 'insensitive' } } }] : undefined,
  };
  const [items, total, byStatus] = await Promise.all([
    prisma.outboundMessage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      ...pageArgs(q),
      include: { client: { select: { id: true, name: true } }, ticket: { select: { id: true, number: true } } },
    }),
    prisma.outboundMessage.count({ where }),
    prisma.outboundMessage.groupBy({ by: ['status'], _count: true }),
  ]);
  res.json({
    ...paged(items.map((m) => ({ ...m, eventLabel: EVENT_LABELS[m.event] })), total, q),
    byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
  });
});

communicationsRouter.post('/messages/:id/resend', async (req, res) => {
  const msg = await prisma.outboundMessage.findUnique({ where: { id: param(req, 'id') } });
  if (!msg) throw notFound('Mensaje');
  if (msg.status === 'ENVIADO') throw conflict('El mensaje ya fue enviado');
  await prisma.outboundMessage.update({ where: { id: msg.id }, data: { status: 'PENDIENTE' } });
  const result = await dispatchMessage(msg.id);
  await audit(req, { action: 'REENVIAR', entity: 'OutboundMessage', entityId: msg.id, summary: result?.status });
  res.json(result);
});

/** Avisos internos del usuario autenticado (personal y clientes). */
export const notificationsRouter = Router();

notificationsRouter.get('/', async (req, res) => {
  const q = query(req, z.object({ unread: z.enum(['true']).optional(), limit: z.coerce.number().int().min(1).max(100).default(30) }));
  const userId = req.auth!.user.id;
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId, readAt: q.unread ? null : undefined }, orderBy: { createdAt: 'desc' }, take: q.limit }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);
  res.json({ items, unread });
});

notificationsRouter.post('/:id/read', async (req, res) => {
  await prisma.notification.updateMany({ where: { id: param(req, 'id'), userId: req.auth!.user.id }, data: { readAt: new Date() } });
  res.json({ ok: true });
});

notificationsRouter.post('/read-all', async (req, res) => {
  await prisma.notification.updateMany({ where: { userId: req.auth!.user.id, readAt: null }, data: { readAt: new Date() } });
  res.json({ ok: true });
});
