import { Router } from 'express';
import { z } from 'zod';
import { sendExport } from '../../lib/export.js';
import { pageArgs, paged, paginationSchema, query } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import type { Prisma } from '../../generated/prisma/client.js';

/** Consulta del registro de auditoría (solo administración). */
export const auditRouter = Router();
auditRouter.use(requirePermission('audit.view'));

/** Historial de auditoría de una entidad concreta. */
auditRouter.get('/entity/:entity/:id', async (req, res) => {
  const items = await prisma.auditLog.findMany({
    where: { entity: req.params.entity as string, entityId: req.params.id as string },
    orderBy: { createdAt: 'desc' },
    take: 100,
    select: { id: true, action: true, summary: true, userLabel: true, createdAt: true, changes: true },
  });
  res.json(items);
});

auditRouter.get('/', async (req, res) => {
  const q = query(
    req,
    paginationSchema.extend({
      entity: z.string().max(50).optional(),
      entityId: z.string().max(50).optional(),
      action: z.string().max(50).optional(),
      userId: z.string().max(50).optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      export: z.enum(['csv', 'xlsx']).optional(),
    }),
  );
  const where: Prisma.AuditLogWhereInput = {
    entity: q.entity,
    entityId: q.entityId,
    action: q.action,
    userId: q.userId,
    createdAt: q.from || q.to ? { gte: q.from, lte: q.to ? new Date(q.to.getTime() + 86_399_999) : undefined } : undefined,
    OR: q.q ? [{ summary: { contains: q.q, mode: 'insensitive' } }, { userLabel: { contains: q.q, mode: 'insensitive' } }, { ip: { contains: q.q } }] : undefined,
  };
  if (q.export) {
    const rows = await prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 100_000 });
    return sendExport(res, q.export, 'auditoria', [
      { header: 'Fecha', value: (a) => a.createdAt },
      { header: 'Usuario', value: (a) => a.userLabel, width: 30 },
      { header: 'Acción', value: (a) => a.action },
      { header: 'Entidad', value: (a) => a.entity },
      { header: 'ID', value: (a) => a.entityId },
      { header: 'Detalle', value: (a) => a.summary, width: 40 },
      { header: 'IP', value: (a) => a.ip },
      { header: 'Cambios', value: (a) => (a.changes ? JSON.stringify(a.changes) : ''), width: 60 },
    ], rows);
  }
  const [items, total, actions, entities] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ distinct: ['action'], select: { action: true }, orderBy: { action: 'asc' } }),
    prisma.auditLog.findMany({ distinct: ['entity'], select: { entity: true }, orderBy: { entity: 'asc' } }),
  ]);
  res.json({ ...paged(items, total, q), actions: actions.map((a) => a.action), entities: entities.map((e) => e.entity) });
});
