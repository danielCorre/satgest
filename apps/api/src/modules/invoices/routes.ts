import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { getCompany } from '../../lib/company.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { sendExport, sendPdf } from '../../lib/export.js';
import { body, csvEnum, optDate, optStr, pageArgs, paged, paginationSchema, param, query, reqStr } from '../../lib/http.js';
import { INVOICE_TYPE_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS } from '../../lib/labels.js';
import { nextInvoiceNumber } from '../../lib/numbering.js';
import { renderInvoicePdf } from '../../lib/pdf/invoice.js';
import { prisma } from '../../lib/prisma.js';
import {
  aeatTimestamp,
  invoiceTypeCode,
  parseSubmissionResponse,
  qrUrl,
  registroAltaHash,
  registroAltaXml,
  soapEnvelope,
  submitSoap,
  verifactuSubmissionConfigured,
} from '../../lib/verifactu.js';
import { requirePermission } from '../../middleware/auth.js';
import { notifyClient } from '../notifications/service.js';
import { lineSchema, linesFromTicket, prepareLines, type LineInput } from '../quotes/service.js';
import { logActivity } from '../tickets/service.js';
import type { Client, Prisma } from '../../generated/prisma/client.js';

export const invoicesRouter = Router();
invoicesRouter.use(requirePermission('invoices.view'));

const PAYMENT_METHODS = ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA', 'BIZUM', 'DOMICILIACION', 'OTRO'] as const;
/** Límite general para facturas simplificadas (art. 4 RD 1619/2012). */
const SIMPLIFIED_LIMIT = 400;

const customerSnapshot = (c: Client) => ({
  customerName: c.name,
  customerTaxId: c.taxId,
  customerAddress: c.address,
  customerPostalCode: c.postalCode,
  customerCity: c.city,
  customerProvince: c.province,
  customerCountry: c.country,
  customerEmail: c.email,
});

// ───────────────────────── Listado ─────────────────────────

const listSchema = paginationSchema.extend({
  status: csvEnum(['BORRADOR', 'EMITIDA', 'ANULADA'] as const),
  paymentStatus: csvEnum(['PENDIENTE', 'PARCIAL', 'PAGADA'] as const),
  type: z.enum(['ORDINARIA', 'SIMPLIFICADA', 'RECTIFICATIVA']).optional(),
  clientId: z.string().optional(),
  ticketId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  overdue: z.enum(['true']).optional(),
  export: z.enum(['csv', 'xlsx']).optional(),
});

invoicesRouter.get('/', async (req, res) => {
  const q = query(req, listSchema);
  const where: Prisma.InvoiceWhereInput = {
    status: q.status?.length ? { in: q.status } : undefined,
    paymentStatus: q.paymentStatus?.length ? { in: q.paymentStatus } : undefined,
    type: q.type,
    clientId: q.clientId,
    ticketId: q.ticketId,
    issueDate: q.from || q.to ? { gte: q.from, lte: q.to ? new Date(q.to.getTime() + 86_399_999) : undefined } : undefined,
    ...(q.overdue ? { status: 'EMITIDA', paymentStatus: { not: 'PAGADA' }, total: { gt: 0 }, dueDate: { lt: new Date() } } : {}),
    OR: q.q
      ? [
          { number: { contains: q.q, mode: 'insensitive' } },
          { customerName: { contains: q.q, mode: 'insensitive' } },
          { customerTaxId: { contains: q.q, mode: 'insensitive' } },
          { ticket: { number: { contains: q.q, mode: 'insensitive' } } },
        ]
      : undefined,
  };
  const include = { ticket: { select: { id: true, number: true } }, client: { select: { id: true, code: true } } } as const;
  const orderBy: Prisma.InvoiceOrderByWithRelationInput[] = [{ issueDate: { sort: 'desc', nulls: 'first' } }, { createdAt: 'desc' }];
  if (q.export) {
    const rows = await prisma.invoice.findMany({ where, include, orderBy, take: 100_000 });
    return sendExport(res, q.export, 'facturas', [
      { header: 'Número', value: (i) => i.number ?? 'BORRADOR' },
      { header: 'Tipo', value: (i) => INVOICE_TYPE_LABELS[i.type] },
      { header: 'Fecha', value: (i) => i.issueDate },
      { header: 'Cliente', value: (i) => i.customerName, width: 30 },
      { header: 'NIF', value: (i) => i.customerTaxId },
      { header: 'Base imponible', value: (i) => i.taxBase.toNumber(), money: true },
      { header: 'IVA', value: (i) => i.taxTotal.toNumber(), money: true },
      { header: 'Total', value: (i) => i.total.toNumber(), money: true },
      { header: 'Cobrado', value: (i) => i.paidAmount.toNumber(), money: true },
      { header: 'Estado de pago', value: (i) => PAYMENT_STATUS_LABELS[i.paymentStatus] },
      { header: 'Forma de pago', value: (i) => (i.paymentMethod ? PAYMENT_METHOD_LABELS[i.paymentMethod] : '') },
      { header: 'Vencimiento', value: (i) => i.dueDate },
      { header: 'Ticket', value: (i) => i.ticket?.number },
      { header: 'Huella VeriFactu', value: (i) => i.vfHash, width: 70 },
    ], rows);
  }
  // Totales: todas las facturas expedidas (las anuladas se compensan con su rectificativa).
  // Pendiente de cobro: solo facturas vigentes con importe positivo (los abonos no se cobran).
  const [items, total, sums, pending] = await Promise.all([
    prisma.invoice.findMany({ where, include, orderBy, ...pageArgs(q) }),
    prisma.invoice.count({ where }),
    prisma.invoice.aggregate({ where: { AND: [where, { status: { not: 'BORRADOR' } }] }, _sum: { total: true, paidAmount: true, taxBase: true } }),
    prisma.invoice.aggregate({ where: { AND: [where, { status: 'EMITIDA', paymentStatus: { not: 'PAGADA' }, total: { gt: 0 } }] }, _sum: { total: true, paidAmount: true } }),
  ]);
  const pendingAmount = Math.round(((pending._sum.total?.toNumber() ?? 0) - (pending._sum.paidAmount?.toNumber() ?? 0)) * 100) / 100;
  res.json({
    ...paged(items, total, q),
    sums: { total: sums._sum.total ?? 0, paid: sums._sum.paidAmount ?? 0, taxBase: sums._sum.taxBase ?? 0, pending: pendingAmount },
  });
});

// ───────────────────────── Borradores ─────────────────────────

const draftSchema = z.object({
  clientId: reqStr(40, 'Seleccione el cliente'),
  ticketId: optStr(40),
  quoteId: optStr(40),
  type: z.enum(['ORDINARIA', 'SIMPLIFICADA']).default('ORDINARIA'),
  dueDate: optDate,
  paymentMethod: z.enum(PAYMENT_METHODS).nullable().optional(),
  globalDiscountPct: z.coerce.number().min(0).max(100).default(0),
  notes: optStr(5000),
  lines: z.array(lineSchema).max(300).default([]),
  fromTicket: z.boolean().default(false),
});

invoicesRouter.post('/', requirePermission('invoices.create'), async (req, res) => {
  const data = body(req, draftSchema);
  const company = await getCompany();
  const client = await prisma.client.findUnique({ where: { id: data.clientId } });
  if (!client) throw badRequest('Cliente no válido');
  let lines: LineInput[] = data.lines;
  let globalDiscountPct = data.globalDiscountPct;
  let ticketId = data.ticketId ?? null;

  if (data.quoteId) {
    const quote = await prisma.quote.findUnique({ where: { id: data.quoteId }, include: { lines: { orderBy: { position: 'asc' } } } });
    if (!quote || quote.clientId !== client.id) throw badRequest('Presupuesto no válido');
    if (quote.status !== 'APROBADO') throw badRequest('Solo se pueden facturar presupuestos aprobados');
    if (!lines.length) {
      lines = quote.lines.map((l) => ({
        type: l.type,
        productId: l.productId,
        description: l.description,
        quantity: l.quantity.toNumber(),
        unitPrice: l.unitPrice.toNumber(),
        discountPct: l.discountPct.toNumber(),
        taxRate: l.taxRate.toNumber(),
      }));
      globalDiscountPct = quote.globalDiscountPct.toNumber();
    }
    ticketId = ticketId ?? quote.ticketId;
  }
  if (ticketId) {
    const t = await prisma.ticket.findUnique({ where: { id: ticketId } });
    if (!t || t.clientId !== client.id) throw badRequest('El ticket no pertenece al cliente');
    if (data.fromTicket && !lines.length) lines = await linesFromTicket(ticketId);
  }
  const { rows, header } = prepareLines(lines, globalDiscountPct);
  const invoice = await prisma.invoice.create({
    data: {
      type: data.type,
      series: data.type === 'SIMPLIFICADA' ? company.simplifiedSeries : company.invoiceSeries,
      clientId: client.id,
      ticketId,
      quoteId: data.quoteId ?? null,
      dueDate: data.dueDate ?? null,
      paymentMethod: data.paymentMethod ?? null,
      notes: data.notes,
      createdById: req.auth!.user.id,
      ...customerSnapshot(client),
      ...header,
      lines: { create: rows },
    },
  });
  await audit(req, { action: 'CREAR_BORRADOR', entity: 'Invoice', entityId: invoice.id, summary: client.name });
  res.status(201).json(invoice);
});

async function loadInvoice(id: string) {
  const inv = await prisma.invoice.findUnique({ where: { id } });
  if (!inv) throw notFound('Factura');
  return inv;
}

invoicesRouter.get('/:id', async (req, res) => {
  const inv = await prisma.invoice.findUnique({
    where: { id: param(req, 'id') },
    include: {
      client: true,
      ticket: { select: { id: true, number: true, status: true } },
      quote: { select: { id: true, number: true } },
      lines: { orderBy: { position: 'asc' }, include: { product: { select: { id: true, code: true, name: true } } } },
      payments: { orderBy: { paidAt: 'asc' }, include: { user: { select: { name: true } } } },
      rectifiedInvoice: { select: { id: true, number: true, issueDate: true, total: true } },
      rectifications: { select: { id: true, number: true, status: true, total: true } },
      createdBy: { select: { name: true } },
      issuedBy: { select: { name: true } },
    },
  });
  if (!inv) throw notFound('Factura');
  res.json({ ...inv, verifactuSubmissionConfigured: verifactuSubmissionConfigured() });
});

invoicesRouter.put('/:id', requirePermission('invoices.create'), async (req, res) => {
  const inv = await loadInvoice(param(req, 'id'));
  if (inv.status !== 'BORRADOR') throw conflict('Las facturas emitidas no pueden modificarse. Emita una factura rectificativa.');
  const data = body(req, draftSchema.omit({ clientId: true, ticketId: true, quoteId: true, fromTicket: true }).extend({ rectificationReason: optStr(500) }));
  const company = await getCompany();
  const { rows, header } = prepareLines(data.lines, data.globalDiscountPct);
  const type = inv.type === 'RECTIFICATIVA' ? 'RECTIFICATIVA' : data.type;
  const updated = await prisma.$transaction(async (tx) => {
    await tx.invoiceLine.deleteMany({ where: { invoiceId: inv.id } });
    return tx.invoice.update({
      where: { id: inv.id },
      data: {
        type,
        series: type === 'RECTIFICATIVA' ? company.rectificativeSeries : type === 'SIMPLIFICADA' ? company.simplifiedSeries : company.invoiceSeries,
        dueDate: data.dueDate ?? null,
        paymentMethod: data.paymentMethod ?? null,
        notes: data.notes,
        rectificationReason: inv.type === 'RECTIFICATIVA' ? (data.rectificationReason ?? inv.rectificationReason) : null,
        ...header,
        lines: { create: rows },
      },
    });
  });
  await audit(req, { action: 'MODIFICAR_BORRADOR', entity: 'Invoice', entityId: inv.id });
  res.json(updated);
});

invoicesRouter.delete('/:id', requirePermission('invoices.create'), async (req, res) => {
  const inv = await loadInvoice(param(req, 'id'));
  if (inv.status !== 'BORRADOR') throw conflict('Solo pueden eliminarse borradores');
  await prisma.invoice.delete({ where: { id: inv.id } });
  await audit(req, { action: 'ELIMINAR_BORRADOR', entity: 'Invoice', entityId: inv.id });
  res.json({ ok: true });
});

// ───────────────────────── Emisión ─────────────────────────

invoicesRouter.post('/:id/issue', requirePermission('invoices.issue'), async (req, res) => {
  const draft = await prisma.invoice.findUnique({ where: { id: param(req, 'id') }, include: { lines: true, client: true, rectifiedInvoice: true } });
  if (!draft) throw notFound('Factura');
  const data = body(req, z.object({ issueDate: optDate, sendEmail: z.boolean().default(true) }));
  if (draft.status !== 'BORRADOR') throw conflict('La factura ya está emitida');
  if (!draft.lines.length) throw badRequest('La factura no tiene conceptos');
  const company = await getCompany();
  const issueDate = data.issueDate ?? new Date();
  if (issueDate.getTime() > Date.now() + 86_400_000) throw badRequest('La fecha de expedición no puede ser futura');

  // Requisitos de factura completa (RD 1619/2012): NIF y domicilio del destinatario.
  if (draft.type === 'ORDINARIA' && (!draft.client.taxId || !draft.client.address)) {
    throw badRequest('Para emitir una factura completa el cliente debe tener NIF y dirección. Complete la ficha del cliente o emita una factura simplificada.');
  }
  if (draft.type === 'RECTIFICATIVA' && !draft.rectificationReason) throw badRequest('Indique el motivo de la rectificación');

  const { header } = prepareLines(
    draft.lines.map((l) => ({ type: l.type, productId: l.productId, description: l.description, quantity: l.quantity.toNumber(), unitPrice: l.unitPrice.toNumber(), discountPct: l.discountPct.toNumber(), taxRate: l.taxRate.toNumber() })),
    draft.globalDiscountPct.toNumber(),
  );
  if (draft.type === 'SIMPLIFICADA' && header.total > SIMPLIFIED_LIMIT) {
    throw badRequest(`Las facturas simplificadas no pueden superar ${SIMPLIFIED_LIMIT} € (IVA incluido). Emita una factura completa.`);
  }
  if (draft.type !== 'RECTIFICATIVA' && header.total <= 0) throw badRequest('El importe total debe ser positivo');

  const issued = await prisma.$transaction(async (tx) => {
    // Serializa la emisión para mantener la numeración y la cadena de huellas sin huecos.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(784512)`;
    const number = await nextInvoiceNumber(tx, draft.series, issueDate);
    const previous = await tx.invoice.findFirst({ where: { status: { not: 'BORRADOR' }, vfHash: { not: null } }, orderBy: { issuedAt: 'desc' } });
    const generatedAt = aeatTimestamp(new Date());
    const typeCode = invoiceTypeCode(draft.type, draft.rectifiedInvoice?.type);
    const hash = registroAltaHash({
      issuerNif: company.taxId,
      number,
      issueDate,
      typeCode,
      taxTotal: header.taxTotal,
      total: header.total,
      previousHash: previous?.vfHash ?? null,
      generatedAt,
    });
    const inv = await tx.invoice.update({
      where: { id: draft.id },
      data: {
        ...header,
        ...customerSnapshot(draft.client),
        status: 'EMITIDA',
        number,
        issueDate,
        dueDate: draft.dueDate ?? new Date(issueDate.getTime() + company.paymentTermsDays * 86_400_000),
        issuedAt: new Date(),
        issuedById: req.auth!.user.id,
        vfHash: hash,
        vfPrevHash: previous?.vfHash ?? null,
        vfGeneratedAt: generatedAt,
        vfInvoiceTypeCode: typeCode,
        vfStatus: company.verifactuEnabled ? 'PENDIENTE' : 'NO_APLICA',
        vfQrUrl: company.verifactuEnabled ? qrUrl(company.taxId, number, issueDate, header.total) : null,
      },
    });
    // Rectificación total: la factura original queda anulada.
    if (draft.type === 'RECTIFICATIVA' && draft.rectifiedInvoice && Math.abs(header.total + draft.rectifiedInvoice.total.toNumber()) < 0.005) {
      await tx.invoice.update({ where: { id: draft.rectifiedInvoice.id }, data: { status: 'ANULADA' } });
    }
    if (inv.ticketId) await logActivity(tx, inv.ticketId, req.auth!.user.id, 'FACTURA', `${INVOICE_TYPE_LABELS[inv.type]} ${number} emitida`, { isPublic: true });
    return inv;
  });

  await audit(req, { action: 'EMITIR', entity: 'Invoice', entityId: issued.id, summary: `${issued.number} · ${issued.total}` });
  if (data.sendEmail) {
    await notifyClient('FACTURA_EMITIDA', { clientId: issued.clientId, ticketId: issued.ticketId, invoiceId: issued.id, attachments: [{ type: 'invoicePdf', id: issued.id }] });
  }
  res.json(issued);
});

invoicesRouter.post('/:id/send', requirePermission('invoices.create', 'invoices.issue'), async (req, res) => {
  const inv = await loadInvoice(param(req, 'id'));
  if (inv.status === 'BORRADOR') throw conflict('Emita la factura antes de enviarla');
  await notifyClient('FACTURA_EMITIDA', { clientId: inv.clientId, ticketId: inv.ticketId, invoiceId: inv.id, attachments: [{ type: 'invoicePdf', id: inv.id }] });
  await audit(req, { action: 'ENVIAR', entity: 'Invoice', entityId: inv.id, summary: inv.number ?? '' });
  res.json({ ok: true });
});

/** Crea un borrador de factura rectificativa (total o parcial) de una factura emitida. */
invoicesRouter.post('/:id/rectify', requirePermission('invoices.issue'), async (req, res) => {
  const original = await prisma.invoice.findUnique({ where: { id: param(req, 'id') }, include: { lines: { orderBy: { position: 'asc' } }, client: true } });
  if (!original) throw notFound('Factura');
  if (original.status !== 'EMITIDA') throw conflict('Solo se pueden rectificar facturas emitidas');
  if (original.type === 'RECTIFICATIVA') throw conflict('No se puede rectificar una factura rectificativa');
  const { reason, full } = body(req, z.object({ reason: reqStr(500, 'Indique el motivo'), full: z.boolean().default(true) }));
  const company = await getCompany();
  const lines: LineInput[] = full
    ? original.lines.map((l) => ({ type: l.type, productId: l.productId, description: l.description, quantity: -l.quantity.toNumber(), unitPrice: l.unitPrice.toNumber(), discountPct: l.discountPct.toNumber(), taxRate: l.taxRate.toNumber() }))
    : [];
  const { rows, header } = prepareLines(lines, original.globalDiscountPct.toNumber());
  const draft = await prisma.invoice.create({
    data: {
      type: 'RECTIFICATIVA',
      series: company.rectificativeSeries,
      clientId: original.clientId,
      ticketId: original.ticketId,
      rectifiedInvoiceId: original.id,
      rectificationReason: reason,
      createdById: req.auth!.user.id,
      paymentMethod: original.paymentMethod,
      ...customerSnapshot(original.client),
      ...header,
      lines: { create: rows },
    },
  });
  await audit(req, { action: 'CREAR_RECTIFICATIVA', entity: 'Invoice', entityId: draft.id, summary: `Rectifica ${original.number}: ${reason}` });
  res.status(201).json(draft);
});

// ───────────────────────── Cobros ─────────────────────────

invoicesRouter.post('/:id/payments', requirePermission('invoices.payments'), async (req, res) => {
  const inv = await loadInvoice(param(req, 'id'));
  if (inv.status !== 'EMITIDA') throw conflict('Solo pueden registrarse cobros en facturas emitidas');
  const data = body(req, z.object({ amount: z.coerce.number().positive('Importe no válido').max(10_000_000), method: z.enum(PAYMENT_METHODS), paidAt: optDate, reference: optStr(100), notes: optStr(500) }));
  const pending = Math.round((inv.total.toNumber() - inv.paidAmount.toNumber()) * 100) / 100;
  if (inv.total.toNumber() < 0) throw conflict('Las rectificativas negativas se liquidan como devolución fuera de este registro');
  if (data.amount - pending > 0.005) throw badRequest(`El importe supera lo pendiente de cobro (${pending.toFixed(2)} €)`);
  const payment = await prisma.$transaction(async (tx) => {
    const p = await tx.payment.create({ data: { invoiceId: inv.id, amount: data.amount, method: data.method, paidAt: data.paidAt ?? new Date(), reference: data.reference, notes: data.notes, userId: req.auth!.user.id } });
    const paid = Math.round((inv.paidAmount.toNumber() + data.amount) * 100) / 100;
    await tx.invoice.update({
      where: { id: inv.id },
      data: { paidAmount: paid, paymentStatus: paid + 0.005 >= inv.total.toNumber() ? 'PAGADA' : 'PARCIAL', paymentMethod: data.method },
    });
    return p;
  });
  await audit(req, { action: 'REGISTRAR_COBRO', entity: 'Invoice', entityId: inv.id, summary: `${inv.number} · ${data.amount} € (${data.method})` });
  res.status(201).json(payment);
});

invoicesRouter.delete('/:id/payments/:paymentId', requirePermission('invoices.issue'), async (req, res) => {
  const inv = await loadInvoice(param(req, 'id'));
  const p = await prisma.payment.findFirst({ where: { id: param(req, 'paymentId'), invoiceId: inv.id } });
  if (!p) throw notFound('Cobro');
  await prisma.$transaction(async (tx) => {
    await tx.payment.delete({ where: { id: p.id } });
    const paid = Math.round((inv.paidAmount.toNumber() - p.amount.toNumber()) * 100) / 100;
    await tx.invoice.update({ where: { id: inv.id }, data: { paidAmount: paid, paymentStatus: paid <= 0 ? 'PENDIENTE' : 'PARCIAL' } });
  });
  await audit(req, { action: 'ANULAR_COBRO', entity: 'Invoice', entityId: inv.id, summary: `${inv.number} · ${p.amount} €` });
  res.json({ ok: true });
});

// ───────────────────────── Documentos y VeriFactu ─────────────────────────

invoicesRouter.get('/:id/pdf', async (req, res) => {
  const { buffer, filename } = await renderInvoicePdf(param(req, 'id'));
  sendPdf(res, buffer, filename, !req.query.download);
});

invoicesRouter.get('/:id/verifactu.xml', requirePermission('invoices.issue'), async (req, res) => {
  const inv = await prisma.invoice.findUnique({ where: { id: param(req, 'id') }, include: { lines: true, rectifiedInvoice: true } });
  if (!inv || !inv.vfHash) throw notFound('Registro de facturación');
  const company = await getCompany();
  const previous = inv.vfPrevHash ? await prisma.invoice.findFirst({ where: { vfHash: inv.vfPrevHash } }) : null;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="RegistroAlta-${inv.number}.xml"`);
  res.send(soapEnvelope(company, [registroAltaXml(inv, company, previous)]));
});

/** Remite a la AEAT los registros pendientes (requiere certificado configurado). */
invoicesRouter.post('/verifactu/submit', requirePermission('invoices.issue'), async (req, res) => {
  const company = await getCompany();
  if (!company.verifactuEnabled) throw conflict('VeriFactu no está activado en la configuración');
  if (!verifactuSubmissionConfigured()) throw conflict('Falta el certificado electrónico para el envío (VERIFACTU_CERT_PATH)');
  const pending = await prisma.invoice.findMany({
    where: { vfStatus: 'PENDIENTE', status: { not: 'BORRADOR' } },
    orderBy: { issuedAt: 'asc' },
    take: 1000,
    include: { lines: true, rectifiedInvoice: true },
  });
  if (!pending.length) return res.json({ sent: 0 });
  const registros = [];
  for (const inv of pending) {
    const previous = inv.vfPrevHash ? await prisma.invoice.findFirst({ where: { vfHash: inv.vfPrevHash } }) : null;
    registros.push(registroAltaXml(inv, company, previous));
  }
  const response = await submitSoap(soapEnvelope(company, registros));
  const parsed = parseSubmissionResponse(response.body);
  for (const inv of pending) {
    const line = parsed.lines.find((l) => l.number === inv.number);
    const ok = line ? line.state === 'Correcto' || line.state === 'AceptadoConErrores' : parsed.status === 'Correcto';
    await prisma.invoice.update({
      where: { id: inv.id },
      data: { vfStatus: ok ? 'ACEPTADO' : response.status >= 400 ? 'PENDIENTE' : 'RECHAZADO', vfResponse: JSON.stringify({ http: response.status, envio: parsed.status, csv: parsed.csv, linea: line ?? null }).slice(0, 5000) },
    });
  }
  await audit(req, { action: 'ENVIO_VERIFACTU', entity: 'Invoice', summary: `${pending.length} registros · ${parsed.status ?? response.status}` });
  res.json({ sent: pending.length, status: parsed.status, csv: parsed.csv, lines: parsed.lines });
});
