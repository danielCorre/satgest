import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { getCompany } from '../../lib/company.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { sendPdf } from '../../lib/export.js';
import { body, clientIp, optStr, param, reqStr, userAgent } from '../../lib/http.js';
import { TICKET_STATUS_LABELS } from '../../lib/labels.js';
import { renderInvoicePdf } from '../../lib/pdf/invoice.js';
import { renderQuotePdf } from '../../lib/pdf/quote.js';
import { prisma } from '../../lib/prisma.js';
import { requireClient } from '../../middleware/auth.js';
import { decideQuote, markQuoteViewed } from '../quotes/service.js';
import { clientMessage, publicTicketView } from './service.js';

/** Portal privado del cliente: acceso exclusivo a sus propios datos. */
export const portalRouter = Router();
portalRouter.use(requireClient);

const clientId = (req: Parameters<typeof requireClient>[0]) => req.auth!.user.clientId!;

portalRouter.get('/summary', async (req, res) => {
  const id = clientId(req);
  const [client, company, open, closed, quotesPending, invoicesPending, devices] = await Promise.all([
    prisma.client.findUniqueOrThrow({ where: { id }, select: { id: true, code: true, name: true, email: true, phone: true, address: true, city: true, preferredChannel: true, marketingConsent: true } }),
    getCompany(),
    prisma.ticket.count({ where: { clientId: id, status: { notIn: ['ENTREGADO', 'CANCELADO'] } } }),
    prisma.ticket.count({ where: { clientId: id, status: { in: ['ENTREGADO', 'CANCELADO'] } } }),
    prisma.quote.count({ where: { clientId: id, status: { in: ['ENVIADO', 'PENDIENTE_APROBACION'] } } }),
    prisma.invoice.count({ where: { clientId: id, status: 'EMITIDA', paymentStatus: { not: 'PAGADA' }, total: { gt: 0 } } }),
    prisma.device.count({ where: { clientId: id } }),
  ]);
  res.json({
    client,
    company: { name: company.name, phone: company.phone, email: company.email, address: [company.address, company.postalCode, company.city].filter(Boolean).join(', ') },
    stats: { open, closed, quotesPending, invoicesPending, devices },
  });
});

portalRouter.get('/tickets', async (req, res) => {
  const tickets = await prisma.ticket.findMany({
    where: { clientId: clientId(req) },
    orderBy: { receivedAt: 'desc' },
    take: 500,
    select: {
      id: true,
      number: true,
      status: true,
      receivedAt: true,
      estimatedDate: true,
      deliveredAt: true,
      problemDescription: true,
      device: { select: { brand: true, model: true, category: { select: { name: true } } } },
      quotes: { where: { status: { in: ['ENVIADO', 'PENDIENTE_APROBACION'] } }, select: { id: true } },
    },
  });
  res.json(tickets.map((t) => ({ ...t, statusLabel: TICKET_STATUS_LABELS[t.status], pendingQuotes: t.quotes.length })));
});

async function ownTicket(req: Parameters<typeof requireClient>[0], id: string) {
  const t = await prisma.ticket.findFirst({ where: { id, clientId: clientId(req) }, select: { id: true } });
  if (!t) throw notFound('Ticket');
  return t;
}

portalRouter.get('/tickets/:id', async (req, res) => {
  const t = await ownTicket(req, param(req, 'id'));
  res.json(await publicTicketView(t.id));
});

portalRouter.post('/tickets/:id/messages', async (req, res) => {
  const t = await ownTicket(req, param(req, 'id'));
  const { body: text } = body(req, z.object({ body: reqStr(3000, 'Escriba su mensaje') }));
  res.status(201).json(await clientMessage(t.id, text, req.auth!.user.id));
});

portalRouter.get('/devices', async (req, res) => {
  const devices = await prisma.device.findMany({
    where: { clientId: clientId(req) },
    orderBy: { createdAt: 'desc' },
    include: {
      category: true,
      tickets: { orderBy: { receivedAt: 'desc' }, select: { id: true, number: true, status: true, receivedAt: true } },
      warranties: { where: { status: 'ACTIVA', endDate: { gte: new Date() } }, select: { endDate: true, ticketId: true } },
    },
  });
  res.json(
    devices.map((d) => ({
      id: d.id,
      category: d.category.name,
      brand: d.brand,
      model: d.model,
      serialNumber: d.serialNumber,
      inventoryNumber: d.inventoryNumber,
      purchaseDate: d.purchaseDate,
      tickets: d.tickets.map((t) => ({ ...t, statusLabel: TICKET_STATUS_LABELS[t.status] })),
      warrantyUntil: d.warranties[0]?.endDate ?? null,
    })),
  );
});

portalRouter.get('/quotes', async (req, res) => {
  res.json(
    await prisma.quote.findMany({
      where: { clientId: clientId(req), status: { not: 'BORRADOR' } },
      orderBy: { issueDate: 'desc' },
      select: { id: true, number: true, status: true, issueDate: true, validUntil: true, total: true, ticket: { select: { id: true, number: true } } },
    }),
  );
});

async function ownQuote(req: Parameters<typeof requireClient>[0], id: string) {
  const q = await prisma.quote.findFirst({ where: { id, clientId: clientId(req), status: { not: 'BORRADOR' } } });
  if (!q) throw notFound('Presupuesto');
  return q;
}

portalRouter.get('/quotes/:id/pdf', async (req, res) => {
  const q = await ownQuote(req, param(req, 'id'));
  await markQuoteViewed(q, { ip: clientIp(req), userAgent: userAgent(req), channel: 'PORTAL', userId: req.auth!.user.id });
  const { buffer, filename } = await renderQuotePdf(q.id);
  sendPdf(res, buffer, filename, !req.query.download);
});

portalRouter.post('/quotes/:id/viewed', async (req, res) => {
  const q = await ownQuote(req, param(req, 'id'));
  await markQuoteViewed(q, { ip: clientIp(req), userAgent: userAgent(req), channel: 'PORTAL', userId: req.auth!.user.id });
  res.json({ ok: true });
});

portalRouter.post('/quotes/:id/decision', async (req, res) => {
  const q = await ownQuote(req, param(req, 'id'));
  const data = body(
    req,
    z.object({
      decision: z.enum(['APROBADO', 'RECHAZADO']),
      name: reqStr(150, 'Indique su nombre'),
      comment: optStr(2000),
      accept: z.boolean(),
    }),
  );
  if (data.decision === 'APROBADO' && !data.accept) throw badRequest('Debe aceptar las condiciones del presupuesto');
  const updated = await decideQuote(q, {
    decision: data.decision,
    channel: 'PORTAL',
    name: data.name,
    comment: data.comment,
    ip: clientIp(req),
    userAgent: userAgent(req),
    actor: { id: req.auth!.user.id, role: 'CLIENTE' },
  });
  await audit(req, { action: data.decision === 'APROBADO' ? 'APROBAR' : 'RECHAZAR', entity: 'Quote', entityId: q.id, summary: `${q.number} · portal · ${data.name}` });
  res.json({ id: updated.id, status: updated.status, decidedAt: updated.decidedAt });
});

portalRouter.get('/invoices', async (req, res) => {
  res.json(
    await prisma.invoice.findMany({
      where: { clientId: clientId(req), status: { not: 'BORRADOR' } },
      orderBy: { issueDate: 'desc' },
      select: { id: true, number: true, type: true, status: true, issueDate: true, dueDate: true, total: true, paidAmount: true, paymentStatus: true, ticket: { select: { id: true, number: true } } },
    }),
  );
});

portalRouter.get('/invoices/:id/pdf', async (req, res) => {
  const inv = await prisma.invoice.findFirst({ where: { id: param(req, 'id'), clientId: clientId(req), status: { not: 'BORRADOR' } } });
  if (!inv) throw notFound('Factura');
  const { buffer, filename } = await renderInvoicePdf(inv.id);
  sendPdf(res, buffer, filename, !req.query.download);
});

portalRouter.patch('/preferences', async (req, res) => {
  const data = body(req, z.object({ preferredChannel: z.enum(['EMAIL', 'WHATSAPP', 'AMBOS', 'NINGUNO']).optional(), marketingConsent: z.boolean().optional() }));
  await prisma.client.update({ where: { id: clientId(req) }, data });
  await audit(req, { action: 'PREFERENCIAS_CLIENTE', entity: 'Client', entityId: clientId(req), changes: data });
  res.json({ ok: true });
});
