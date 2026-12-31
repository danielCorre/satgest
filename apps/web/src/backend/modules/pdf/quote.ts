import type { Ctx } from '../../core/context';
import { fmtDate, fmtDateTime, LINE_TYPE_LABELS, QUOTE_STATUS_LABELS } from '../../core/labels';
import { calculateTotals, formatEUR } from '../../core/money';
import type { LineType, QuoteStatus } from '../../core/types';
import { getCompany } from '../shared';
import { C, createDoc, d, drawFooters, drawHeader, ensureSpace, finish, keyValues, loadLogo, paragraph, sectionTitle, signatureBox, table, totalsBlock } from './base';

const DECISION_CHANNEL: Record<string, string> = {
  PRESENCIAL: 'Presencial',
  TELEFONO: 'Teléfono',
  EMAIL: 'Correo electrónico',
};

const pct = (n: number) => `${n.toLocaleString('es-ES', { maximumFractionDigits: 2 })} %`;
const qty = (n: number) => n.toLocaleString('es-ES', { maximumFractionDigits: 2 });

/** Lo necesario para el documento del presupuesto. */
export interface QuotePdfData {
  number: string;
  status: QuoteStatus;
  issueDate: string;
  validUntil: string;
  globalDiscountPct: number;
  notes: string | null;
  conditions: string | null;
  decidedAt: string | null;
  decisionName: string | null;
  decisionChannel?: string | null;
  decisionComment?: string | null;
  client?: { name: string; code?: string } | null;
  ticket: { id: string; number: string } | null;
  device?: { category: string; brand: string; model: string; serialNumber: string | null } | null;
  problemDescription?: string | null;
  lines: { type: LineType; description: string; quantity: number; unitPrice: number; discountPct: number; lineBase: number }[];
}

export interface QuotePdfClient {
  name: string;
  center?: string | null;
  email?: string | null;
}

export async function renderQuotePdf(ctx: Ctx, quote: QuotePdfData, client: QuotePdfClient | null) {
  const company = await getCompany(ctx);
  const logo = await loadLogo(ctx);
  const doc = createDoc({ title: `Presupuesto ${quote.number}` });

  drawHeader(doc, company, logo, 'Presupuesto', [
    ['Número', quote.number],
    ['Fecha de emisión', fmtDate(d(quote.issueDate))],
    ['Válido hasta', fmtDate(d(quote.validUntil))],
    ...(quote.ticket ? ([['Orden de reparación', quote.ticket.number]] as [string, string][]) : []),
    ['Estado', QUOTE_STATUS_LABELS[quote.status]],
  ]);

  const cl = client ?? { name: quote.client?.name ?? '' };
  sectionTitle(doc, 'Solicitante');
  keyValues(doc, [
    ['Nombre y apellidos', cl.name],
    ['Centro o departamento', cl.center ?? null],
    ['Correo electrónico', cl.email ?? null],
  ]);

  if (quote.device) {
    const dv = quote.device;
    sectionTitle(doc, 'Equipo');
    keyValues(doc, [
      ['Equipo', `${dv.category} · ${dv.brand} ${dv.model}`],
      ['Nº de serie', dv.serialNumber],
      ['Avería declarada', quote.problemDescription ?? null],
    ]);
  }

  sectionTitle(doc, 'Conceptos');
  const lines = [...quote.lines];
  table(
    doc,
    [
      { header: 'Concepto', width: 54 },
      { header: 'Cant.', width: 8, align: 'right' },
      { header: 'Precio', width: 12, align: 'right' },
      { header: 'Dto.', width: 8, align: 'right' },
      { header: 'Importe', width: 14, align: 'right' },
    ],
    lines.map((l) => [
      `${l.description}\n${LINE_TYPE_LABELS[l.type]}`,
      qty(l.quantity),
      formatEUR(l.unitPrice),
      l.discountPct ? pct(l.discountPct) : '',
      formatEUR(l.lineBase),
    ]),
  );

  const totals = calculateTotals(lines, quote.globalDiscountPct);
  totalsBlock(doc, [
    ['Subtotal', formatEUR(totals.subtotal)],
    ...(totals.discountTotal ? ([['Descuentos', `-${formatEUR(totals.discountTotal)}`]] as [string, string][]) : []),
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
      ['Fecha y hora', fmtDateTime(d(quote.decidedAt))],
      ['Por', quote.decisionName],
      ['Canal', quote.decisionChannel ? DECISION_CHANNEL[quote.decisionChannel] : undefined],
      ['Comentario', quote.decisionComment ?? undefined],
    ]);
  } else {
    signatureBox(doc, left, y, 240, 'Conforme del cliente (firma, nombre y fecha)', null);
    doc.y = y + 80;
  }

  drawFooters(doc, (company.privacyNotice ?? '').split('\n')[0]);
  return finish(doc, `Presupuesto-${quote.number}.pdf`);
}
