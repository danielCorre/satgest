import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { can, requirePermission } from '../../middleware/auth.js';
import { WORKSHOP_STATUSES } from '../tickets/status-machine.js';
import { computeStats } from './service.js';

export const dashboardRouter = Router();
dashboardRouter.use(requirePermission('dashboard.view'));

export const periodSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  techId: z.string().optional(),
  branchId: z.string().optional(),
});

export function resolvePeriod(q: { from?: Date; to?: Date }) {
  const now = new Date();
  const from = q.from ?? new Date(now.getFullYear(), now.getMonth(), 1);
  const to = q.to ? new Date(q.to.getTime() + 86_399_999) : now;
  return { from, to };
}

dashboardRouter.get('/', async (req, res) => {
  const q = query(req, periodSchema);
  const { from, to } = resolvePeriod(q);
  // Los técnicos solo ven sus propios indicadores.
  const techId = can(req, 'tickets.viewAll') ? q.techId : req.auth!.user.id;
  res.json(await computeStats({ from, to, techId, branchId: q.branchId, includeFinancial: can(req, 'dashboard.financial') }));
});

/** Listas operativas para el panel: atrasados, pendientes de recogida y próximos vencimientos. */
dashboardRouter.get('/worklists', async (req, res) => {
  const techFilter = can(req, 'tickets.viewAll') ? {} : { assignedTechId: req.auth!.user.id };
  const select = {
    id: true,
    number: true,
    status: true,
    priority: true,
    estimatedDate: true,
    receivedAt: true,
    client: { select: { name: true } },
    device: { select: { brand: true, model: true } },
    assignedTech: { select: { name: true } },
  } as const;
  const [overdue, pickup, critical, unassigned] = await Promise.all([
    prisma.ticket.findMany({ where: { ...techFilter, status: { in: WORKSHOP_STATUSES }, estimatedDate: { lt: new Date() } }, orderBy: { estimatedDate: 'asc' }, take: 10, select }),
    prisma.ticket.findMany({ where: { ...techFilter, status: 'PENDIENTE_RECOGIDA' }, orderBy: { updatedAt: 'asc' }, take: 10, select }),
    prisma.ticket.findMany({ where: { ...techFilter, priority: { in: ['CRITICA', 'ALTA'] }, status: { notIn: ['ENTREGADO', 'CANCELADO', 'PENDIENTE_RECOGIDA'] } }, orderBy: [{ priority: 'desc' }, { receivedAt: 'asc' }], take: 10, select }),
    prisma.ticket.findMany({ where: { assignedTechId: null, status: { in: ['RECIBIDO', 'PENDIENTE_DIAGNOSTICO'] } }, orderBy: { receivedAt: 'asc' }, take: 10, select }),
  ]);
  res.json({ overdue, pickup, critical, unassigned });
});
