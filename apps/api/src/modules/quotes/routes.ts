import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { getCompany } from '../../lib/company.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { sendExport, sendPdf } from '../../lib/export.js';
import { body, clientIp, csvEnum, optDate, optStr, pageArgs, paged, paginationSchema, param, query, reqStr, userAgent } from '../../lib/http.js';
import { QUOTE_STATUS_LABELS } from '../../lib/labels.js';
import { nextQuoteNumber } from '../../lib/numbering.js';
import { renderQuotePdf } from '../../lib/pdf/quote.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import { notifyClient } from '../notifications/service.js';
import { changeStatus, logActivity, ticketScope } from '../tickets/service.js';
import { assertEditable, decideQuote, lineSchema, linesFromTicket, prepareLines } from './service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { QuoteStatus } from '../../generated/prisma/enums.js';

export const quotesRouter = Router();
quotesRouter.use(requirePermission('quotes.view'));

const STATUSES = Object.values(QuoteStatus) as [QuoteStatus, ...QuoteStatus[]];

const listSchema = paginationSchema.extend({
  status: csvEnum(STATUSES),
  clientId: z.string().optional(),
  ticketId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  export: z.enum(['csv', 'xlsx']).optional(),
});

quotesRouter.get('/', async (req, res) => {
  const q = query(req, listSchema);
  const where: Prisma.QuoteWhereInput = {
    status: q.status?.length ? { in: q.status } : undefined,
    clientId: q.clientId,
    ticketId: q.ticketId,
    issueDate: q.from || q.to ? { gte: q.from, lte: q.to ? new Date(q.to.getTime() + 86_399_999) : undefined } : undefined,
    OR: q.q
      ? [
          { number: { contains: q.q, mode: 'insensitive' } },
          { client: { name: { contains: q.q, mode: 'insensitive' } } },
          { ticket: { number: { contains: q.q, mode: 'insensitive' } } },
        ]
      : undefined,
  };
  if (req.auth!.user.role === 'TECNICO') where.AND = [{ OR: [{ ticket: ticketScope(req) }, { createdById: req.auth!.user.id }] }];
  const include = { client: { select: { id: true, name: true, code: true } }, ticket: { select: { id: true, number: true } }, createdBy: { select: { name: true } } } as const;
  if (q.export) {
    const rows = await prisma.quote.findMany({ where, include, orderBy: { issueDate: 'desc' }, take: 50_000 });
    return sendExport(res, q.export, 'presupuestos', [
      { header: 'Número', value: (x) => x.number },
      { header: 'Fecha', value: (x) => x.issueDate },
      { header: 'Válido hasta', value: (x) => x.validUntil },
      { header: 'Cliente', value: (x) => x.client.name, width: 30 },
      { header: 'Ticket', value: (x) => x.ticket?.number },
      { header: 'Estado', value: (x) => QUOTE_STATUS_LABELS[x.status] },
      { header: 'Base imponible', value: (x) => x.taxBase.toNumber(), money: true },
      { header: 'IVA', value: (x) => x.taxTotal.toNumber(), money: true },
      { header: 'Total', value: (x) => x.total.toNumber(), money: true },
      { header: 'Decisión', value: (x) => x.decidedAt },
    ], rows);
  }
  const [items, total] = await Promise.all([
    prisma.quote.findMany({ where, include, orderBy: { issueDate: 'desc' }, ...pageArgs(q) }),
    prisma.quote.count({ where }),
  ]);
  res.json(paged(items, total, q));
});

const quoteSchema = z.object({
  clientId: reqStr(40, 'Seleccione el cliente'),
  ticketId: optStr(40),
  validUntil: optDate,
  globalDiscountPct: z.coerce.number().min(0).max(100).default(0),
  notes: optStr(5000),
  conditions: optStr(10000),
  lines: z.array(lineSchema).max(200).default([]),
  fromTicket: z.boolean().default(false),
});

quotesRouter.post('/', requirePermission('quotes.create'), async (req, res) => {
  const data = body(req, quoteSchema);
  const company = await getCompany();
  let ticket = null;
  if (data.ticketId) {
    ticket = await prisma.ticket.findFirst({ where: { AND: [{ id: data.ticketId }, ticketScope(req)] } });
    if (!ticket) throw badRequest('Ticket no válido');
    if (ticket.clientId !== data.clientId) throw badRequest('El ticket pertenece a otro cliente');
  }
  const lines = data.fromTicket && ticket && !data.lines.length ? await linesFromTicket(ticket.id) : data.lines;
  const { rows, header } = prepareLines(lines, data.globalDiscountPct);
  const validUntil = data.validUntil ?? new Date(Date.now() + company.quoteValidityDays * 86_400_000);
  const quote = await prisma.$transaction(async (tx) => {
    const qd = await tx.quote.create({
      data: {
        number: await nextQuoteNumber(tx),
        clientId: data.clientId,
        ticketId: data.ticketId ?? null,
        validUntil,
        notes: data.notes,
        conditions: data.conditions,
        createdById: req.auth!.user.id,
        ...header,
        lines: { create: rows },
      },
    });
    await tx.quoteEvent.create({ data: { quoteId: qd.id, type: 'CREADO', userId: req.auth!.user.id } });
    if (ticket) await logActivity(tx, ticket.id, req.auth!.user.id, 'PRESUPUESTO', `Presupuesto ${qd.number} creado (borrador)`);
    return qd;
  });
  if (ticket?.status === 'EN_DIAGNOSTICO') {
    await changeStatus(req, ticket, 'PENDIENTE_PRESUPUESTO', { system: true, comment: `Presupuesto ${quote.number} en preparación` });
  }
  await audit(req, { action: 'CREAR', entity: 'Quote', entityId: quote.id, summary: quote.number });
  res.status(201).json(quote);
});

async function loadQuote(id: string) {
  const quote = await prisma.quote.findUnique({ where: { id } });
  if (!quote) throw notFound('Presupuesto');
  return quote;
}

quotesRouter.get('/:id', async (req, res) => {
  const quote = await prisma.quote.findUnique({
    where: { id: param(req, 'id') },
    include: {
      client: true,
      ticket: { include: { device: { include: { category: true } } } },
      lines: { orderBy: { position: 'asc' }, include: { product: { select: { id: true, code: true, name: true, stock: true } } } },
      events: { orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true } } } },
      createdBy: { select: { id: true, name: true } },
      invoices: { select: { id: true, number: true, status: true, total: true } },
    },
  });
  if (!quote) throw notFound('Presupuesto');
  res.json(quote);
});

quotesRouter.put('/:id', requirePermission('quotes.create'), async (req, res) => {
  const quote = await loadQuote(param(req, 'id'));
  assertEditable(quote);
  const data = body(req, quoteSchema.omit({ clientId: true, ticketId: true, fromTicket: true }));
  const { rows, header } = prepareLines(data.lines, data.globalDiscountPct);
  const updated = await prisma.$transaction(async (tx) => {
    await tx.quoteLine.deleteMany({ where: { quoteId: quote.id } });
    const u = await tx.quote.update({
      where: { id: quote.id },
      data: { validUntil: data.validUntil ?? quote.validUntil, notes: data.notes, conditions: data.conditions, ...header, lines: { create: rows } },
    });
    await tx.quoteEvent.create({ data: { quoteId: quote.id, type: 'MODIFICADO', userId: req.auth!.user.id } });
    return u;
  });
  await audit(req, { action: 'MODIFICAR', entity: 'Quote', entityId: quote.id, summary: `${quote.number} · total ${header.total}` });
  res.json(updated);
});

quotesRouter.post('/:id/send', requirePermission('quotes.send'), async (req, res) => {
  const quote = await loadQuote(param(req, 'id'));
  const { sendEmail } = body(req, z.object({ sendEmail: z.boolean().default(true) }));
  if (quote.status !== 'BORRADOR') throw conflict('El presupuesto ya fue enviado');
  const lines = await prisma.quoteLine.count({ where: { quoteId: quote.id } });
  if (!lines) throw badRequest('El presupuesto no tiene conceptos');
  if (quote.validUntil < new Date()) throw badRequest('La fecha de validez ya ha pasado. Modifíquela antes de enviar.');
  await prisma.$transaction([
    prisma.quote.update({ where: { id: quote.id }, data: { status: 'ENVIADO', sentAt: new Date(), issueDate: new Date() } }),
    prisma.quoteEvent.create({ data: { quoteId: quote.id, type: 'ENVIADO', userId: req.auth!.user.id, comment: sendEmail ? 'Notificado al cliente' : 'Entregado en mano / sin notificación' } }),
  ]);
  if (quote.ticketId) {
    const ticket = await prisma.ticket.findUniqueOrThrow({ where: { id: quote.ticketId } });
    await logActivity(prisma, ticket.id, req.auth!.user.id, 'PRESUPUESTO', `Presupuesto ${quote.number} enviado al cliente`, { isPublic: true });
    // También antes del diagnóstico: presupuesto directo en mostrador para una reparación conocida.
    if (['RECIBIDO', 'PENDIENTE_DIAGNOSTICO', 'EN_DIAGNOSTICO', 'PENDIENTE_PRESUPUESTO', 'PENDIENTE_APROBACION'].includes(ticket.status)) {
      await changeStatus(req, ticket, 'PRESUPUESTO_ENVIADO', { system: true, notify: false, comment: `Presupuesto ${quote.number}` });
    }
  }
  if (sendEmail) await notifyClient('PRESUPUESTO_ENVIADO', { clientId: quote.clientId, ticketId: quote.ticketId, quoteId: quote.id, attachments: [{ type: 'quotePdf', id: quote.id }] });
  await audit(req, { action: 'ENVIAR', entity: 'Quote', entityId: quote.id, summary: quote.number });
  res.json(await loadQuote(quote.id));
});

quotesRouter.post('/:id/decision', requirePermission('quotes.decide'), async (req, res) => {
  const quote = await loadQuote(param(req, 'id'));
  const data = body(
    req,
    z.object({
      decision: z.enum(['APROBADO', 'RECHAZADO']),
      channel: z.enum(['PRESENCIAL', 'TELEFONO', 'EMAIL']),
      name: reqStr(150, 'Indique el nombre de quien acepta o rechaza'),
      comment: optStr(2000),
    }),
  );
  const updated = await decideQuote(quote, {
    ...data,
    ip: clientIp(req),
    userAgent: userAgent(req),
    actor: { id: req.auth!.user.id, role: req.auth!.user.role },
  });
  await audit(req, { action: data.decision === 'APROBADO' ? 'APROBAR' : 'RECHAZAR', entity: 'Quote', entityId: quote.id, summary: `${quote.number} · ${data.channel} · ${data.name}` });
  res.json(updated);
});

quotesRouter.post('/:id/reopen', requirePermission('quotes.create'), async (req, res) => {
  const quote = await loadQuote(param(req, 'id'));
  if (quote.status === 'BORRADOR' || quote.status === 'APROBADO') throw conflict('Este presupuesto no puede reabrirse');
  const invoiced = await prisma.invoice.count({ where: { quoteId: quote.id } });
  if (invoiced) throw conflict('El presupuesto ya está facturado');
  await prisma.$transaction([
    prisma.quote.update({ where: { id: quote.id }, data: { status: 'BORRADOR', decidedAt: null, decisionChannel: null, decisionName: null, decisionComment: null, decisionIp: null, viewedAt: null } }),
    prisma.quoteEvent.create({ data: { quoteId: quote.id, type: 'REABIERTO', userId: req.auth!.user.id } }),
  ]);
  await audit(req, { action: 'REABRIR', entity: 'Quote', entityId: quote.id, summary: quote.number });
  res.json(await loadQuote(quote.id));
});

quotesRouter.post('/:id/duplicate', requirePermission('quotes.create'), async (req, res) => {
  const quote = await prisma.quote.findUnique({ where: { id: param(req, 'id') }, include: { lines: { orderBy: { position: 'asc' } } } });
  if (!quote) throw notFound('Presupuesto');
  const company = await getCompany();
  const copy = await prisma.$transaction(async (tx) => {
    const c = await tx.quote.create({
      data: {
        number: await nextQuoteNumber(tx),
        clientId: quote.clientId,
        ticketId: quote.ticketId,
        validUntil: new Date(Date.now() + company.quoteValidityDays * 86_400_000),
        globalDiscountPct: quote.globalDiscountPct,
        subtotal: quote.subtotal,
        discountTotal: quote.discountTotal,
        taxBase: quote.taxBase,
        taxTotal: quote.taxTotal,
        total: quote.total,
        notes: quote.notes,
        conditions: quote.conditions,
        createdById: req.auth!.user.id,
        lines: { create: quote.lines.map(({ id, quoteId, ...l }) => l) },
      },
    });
    await tx.quoteEvent.create({ data: { quoteId: c.id, type: 'CREADO', userId: req.auth!.user.id, comment: `Copia de ${quote.number}` } });
    return c;
  });
  await audit(req, { action: 'DUPLICAR', entity: 'Quote', entityId: copy.id, summary: `${quote.number} → ${copy.number}` });
  res.status(201).json(copy);
});

quotesRouter.delete('/:id', requirePermission('quotes.create'), async (req, res) => {
  const quote = await loadQuote(param(req, 'id'));
  if (quote.status !== 'BORRADOR' || quote.sentAt) throw conflict('Solo pueden eliminarse borradores que nunca se han enviado');
  await prisma.quote.delete({ where: { id: quote.id } });
  await audit(req, { action: 'ELIMINAR', entity: 'Quote', entityId: quote.id, summary: quote.number });
  res.json({ ok: true });
});

quotesRouter.get('/:id/pdf', async (req, res) => {
  const { buffer, filename } = await renderQuotePdf(param(req, 'id'));
  sendPdf(res, buffer, filename, !req.query.download);
});
