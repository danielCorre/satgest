import { getCompany } from '../company.js';
import { notFound } from '../errors.js';
import { fmtDate, fmtDateTime, LINE_TYPE_LABELS, QUOTE_STATUS_LABELS } from '../labels.js';
import { calculateTotals, formatEUR } from '../money.js';
import { prisma } from '../prisma.js';
import { C, createDoc, drawFooters, drawHeader, keyValues, loadLogo, paragraph, sectionTitle, signatureBox, table, toBuffer, totalsBlock, ensureSpace } from './base.js';

const DECISION_CHANNEL: Record<string, string> = {
  PORTAL: 'Portal del cliente',
  ENLACE_PUBLICO: 'Enlace de consulta',
  PRESENCIAL: 'Presencial',
  TELEFONO: 'Teléfono',
  EMAIL: 'Correo electrónico',
};

const pct = (n: number) => `${n.toLocaleString('es-ES', { maximumFractionDigits: 2 })} %`;
const qty = (n: number) => n.toLocaleString('es-ES', { maximumFractionDigits: 2 });

export async function renderQuotePdf(quoteId: string) {
  const quote = await prisma.quote.findUnique({
    where: { id: quoteId },
    include: { client: true, lines: { orderBy: { position: 'asc' } }, ticket: { include: { device: { include: { category: true } } } } },
  });
  if (!quote) throw notFound('Presupuesto');
  const company = await getCompany();
  const logo = await loadLogo(company);
  const doc = createDoc({ title: `Presupuesto ${quote.number}` });

  drawHeader(doc, company, logo, 'Presupuesto', [
    ['Número', quote.number],
    ['Fecha de emisión', fmtDate(quote.issueDate)],
    ['Válido hasta', fmtDate(quote.validUntil)],
    ...(quote.ticket ? ([['Orden de reparación', quote.ticket.number]] as [string, string][]) : []),
    ['Estado', QUOTE_STATUS_LABELS[quote.status]],
  ]);

  const cl = quote.client;
  sectionTitle(doc, 'Cliente');
  keyValues(doc, [
    ['Nombre / razón social', cl.name],
    ['NIF / CIF', cl.taxId],
    ['Dirección', [cl.address, cl.postalCode, cl.city, cl.province].filter(Boolean).join(', ')],
    ['Contacto', [cl.phone, cl.email].filter(Boolean).join(' · ')],
  ]);

  if (quote.ticket) {
    const d = quote.ticket.device;
    sectionTitle(doc, 'Equipo');
    keyValues(doc, [
      ['Equipo', `${d.category.name} · ${d.brand} ${d.model}`],
      ['Nº de serie', d.serialNumber],
      ['Avería declarada', quote.ticket.problemDescription],
    ]);
  }

  sectionTitle(doc, 'Conceptos');
  const lines = quote.lines.map((l) => ({
    quantity: l.quantity.toNumber(),
    unitPrice: l.unitPrice.toNumber(),
    discountPct: l.discountPct.toNumber(),
    taxRate: l.taxRate.toNumber(),
  }));
  table(
    doc,
    [
      { header: 'Concepto', width: 46 },
      { header: 'Cant.', width: 8, align: 'right' },
      { header: 'Precio', width: 12, align: 'right' },
      { header: 'Dto.', width: 8, align: 'right' },
      { header: 'IVA', width: 8, align: 'right' },
      { header: 'Importe', width: 14, align: 'right' },
    ],
    quote.lines.map((l) => [
      `${l.description}\n${LINE_TYPE_LABELS[l.type]}`,
      qty(l.quantity.toNumber()),
      formatEUR(l.unitPrice),
      l.discountPct.toNumber() ? pct(l.discountPct.toNumber()) : '',
      pct(l.taxRate.toNumber()),
      formatEUR(l.lineBase),
    ]),
  );

  const totals = calculateTotals(lines, quote.globalDiscountPct.toNumber());
  totalsBlock(doc, [
    ['Subtotal', formatEUR(totals.subtotal)],
    ...(totals.discountTotal ? ([['Descuentos', `-${formatEUR(totals.discountTotal)}`]] as [string, string][]) : []),
    ['Base imponible', formatEUR(totals.taxBase)],
    ...totals.breakdown.map((b) => [`IVA ${pct(b.rate)} s/ ${formatEUR(b.base)}`, formatEUR(b.tax)] as [string, string]),
    ['TOTAL', formatEUR(totals.total), true],
  ]);

  if (quote.notes) {
    sectionTitle(doc, 'Observaciones');
    paragraph(doc, quote.notes);
  }
  const conditions = quote.conditions ?? company.quoteConditions;
  if (conditions) {
    sectionTitle(doc, 'Condiciones');
    paragraph(doc, conditions, { size: 7.5, color: C.muted });
  }

  ensureSpace(doc, 95);
  sectionTitle(doc, 'Aceptación');
  const y = doc.y;
  const left = doc.page.margins.left;
  if (quote.status === 'APROBADO' || quote.status === 'RECHAZADO') {
    const approved = quote.status === 'APROBADO';
    doc.font('Helvetica-Bold').fontSize(10).fillColor(approved ? C.green : C.red).text(approved ? 'PRESUPUESTO ACEPTADO' : 'PRESUPUESTO RECHAZADO', left, y);
    keyValues(doc, [
      ['Fecha y hora', fmtDateTime(quote.decidedAt)],
      ['Por', quote.decisionName],
      ['Canal', quote.decisionChannel ? DECISION_CHANNEL[quote.decisionChannel] : null],
      ['Comentario', quote.decisionComment],
    ]);
  } else {
    signatureBox(doc, left, y, 240, 'Conforme del cliente (firma, nombre y fecha)', null);
    doc.y = y + 80;
  }

  drawFooters(doc, company.privacyNotice.split('\n')[0]);
  return { buffer: await toBuffer(doc), filename: `Presupuesto-${quote.number}.pdf` };
}
