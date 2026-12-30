import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../lib/http.js';
import { TICKET_STATUS_LABELS } from '../../lib/labels.js';
import { normalizeTaxId } from '../../lib/validators.js';
import { prisma } from '../../lib/prisma.js';
import { can } from '../../middleware/auth.js';
import { ticketScope } from '../tickets/service.js';

/** Buscador global: tickets, clientes, equipos, presupuestos, facturas y productos. */
export const searchRouter = Router();

searchRouter.get('/', async (req, res) => {
  const { q } = query(req, z.object({ q: z.string().trim().min(2).max(100) }));
  const ci = { contains: q, mode: 'insensitive' as const };
  const digits = q.replace(/\D/g, '');
  const take = 6;

  const [tickets, clients, devices, quotes, invoices, products] = await Promise.all([
    can(req, 'tickets.view')
      ? prisma.ticket.findMany({
          where: { AND: [ticketScope(req), { OR: [{ number: ci }, { device: { serialNumber: ci } }, { client: { name: ci } }, { problemDescription: ci }] }] },
          orderBy: { receivedAt: 'desc' },
          take,
          select: { id: true, number: true, status: true, client: { select: { name: true } }, device: { select: { brand: true, model: true } } },
        })
      : [],
    can(req, 'clients.view')
      ? prisma.client.findMany({
          where: {
            OR: [
              { name: ci },
              { tradeName: ci },
              { email: ci },
              { code: ci },
              { taxId: { contains: normalizeTaxId(q), mode: 'insensitive' } },
              ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : []),
            ],
          },
          take,
          select: { id: true, code: true, name: true, phone: true, email: true },
        })
      : [],
    can(req, 'devices.view')
      ? prisma.device.findMany({
          where: { OR: [{ serialNumber: ci }, { inventoryNumber: ci }, { model: ci }] },
          take,
          select: { id: true, brand: true, model: true, serialNumber: true, client: { select: { name: true } } },
        })
      : [],
    can(req, 'quotes.view') && req.auth!.user.role !== 'TECNICO'
      ? prisma.quote.findMany({ where: { OR: [{ number: ci }, { client: { name: ci } }] }, take, orderBy: { issueDate: 'desc' }, select: { id: true, number: true, status: true, total: true, client: { select: { name: true } } } })
      : [],
    can(req, 'invoices.view')
      ? prisma.invoice.findMany({ where: { OR: [{ number: ci }, { customerName: ci }, { customerTaxId: ci }] }, take, orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, total: true, customerName: true } })
      : [],
    can(req, 'inventory.view')
      ? prisma.product.findMany({ where: { OR: [{ code: ci }, { name: ci }, { reference: ci }] }, take, select: { id: true, code: true, name: true, stock: true } })
      : [],
  ]);

  res.json({
    tickets: tickets.map((t) => ({ ...t, statusLabel: TICKET_STATUS_LABELS[t.status] })),
    clients,
    devices,
    quotes,
    invoices,
    products,
  });
});
