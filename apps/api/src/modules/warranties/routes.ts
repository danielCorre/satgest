import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { conflict, notFound } from '../../lib/errors.js';
import { body, pageArgs, paged, paginationSchema, param, query, reqStr } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Prisma } from '../../generated/prisma/client.js';

export const warrantiesRouter = Router();

warrantiesRouter.get('/', requirePermission('tickets.view'), async (req, res) => {
  const q = query(
    req,
    paginationSchema.extend({
      clientId: z.string().optional(),
      deviceId: z.string().optional(),
      state: z.enum(['vigentes', 'caducadas', 'anuladas', 'todas']).default('vigentes'),
    }),
  );
  const now = new Date();
  const where: Prisma.WarrantyWhereInput = {
    clientId: q.clientId,
    deviceId: q.deviceId,
    ...(q.state === 'vigentes' ? { status: 'ACTIVA', endDate: { gte: now } } : {}),
    ...(q.state === 'caducadas' ? { status: 'ACTIVA', endDate: { lt: now } } : {}),
    ...(q.state === 'anuladas' ? { status: 'ANULADA' } : {}),
    ...(q.q
      ? {
          OR: [
            { ticket: { number: { contains: q.q, mode: 'insensitive' } } },
            { client: { name: { contains: q.q, mode: 'insensitive' } } },
            { device: { serialNumber: { contains: q.q, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };
  const [items, total] = await Promise.all([
    prisma.warranty.findMany({
      where,
      orderBy: { endDate: 'asc' },
      ...pageArgs(q),
      include: {
        ticket: { select: { id: true, number: true } },
        client: { select: { id: true, name: true } },
        device: { select: { id: true, brand: true, model: true, serialNumber: true } },
        _count: { select: { claims: true } },
      },
    }),
    prisma.warranty.count({ where }),
  ]);
  res.json(paged(items.map((w) => ({ ...w, expired: w.endDate < now })), total, q));
});

warrantiesRouter.post('/:id/void', requirePermission('tickets.qc', 'tickets.update'), async (req, res) => {
  const id = param(req, 'id');
  const { reason } = body(req, z.object({ reason: reqStr(1000, 'Indique el motivo') }));
  const w = await prisma.warranty.findUnique({ where: { id } });
  if (!w) throw notFound('Garantía');
  if (w.status === 'ANULADA') throw conflict('La garantía ya está anulada');
  const updated = await prisma.warranty.update({ where: { id }, data: { status: 'ANULADA', voidReason: reason } });
  await prisma.ticketActivity.create({ data: { ticketId: w.ticketId, userId: req.auth!.user.id, type: 'GARANTIA', content: `Garantía anulada: ${reason}`, isPublic: true } });
  await audit(req, { action: 'ANULAR_GARANTIA', entity: 'Warranty', entityId: id, summary: reason });
  res.json(updated);
});
