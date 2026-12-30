import { getCompany } from '../company.js';
import { notFound } from '../errors.js';
import { fmtDate, INVOICE_TYPE_LABELS, LINE_TYPE_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS } from '../labels.js';
import { calculateTotals, formatEUR } from '../money.js';
import { prisma } from '../prisma.js';
import { C, createDoc, drawFooters, drawHeader, keyValues, loadLogo, paragraph, qrBuffer, sectionTitle, table, toBuffer, totalsBlock } from './base.js';

const pct = (n: number) => `${n.toLocaleString('es-ES', { maximumFractionDigits: 2 })} %`;
const qty = (n: number) => n.toLocaleString('es-ES', { maximumFractionDigits: 2 });

export async function renderInvoicePdf(invoiceId: string) {
  const inv = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: { lines: { orderBy: { position: 'asc' } }, ticket: true, rectifiedInvoice: true, payments: true },
  });
  if (!inv) throw notFound('Factura');
  const company = await getCompany();
  const logo = await loadLogo(company);
  const isDraft = inv.status === 'BORRADOR';
  const doc = createDoc({ title: `${INVOICE_TYPE_LABELS[inv.type]} ${inv.number ?? 'borrador'}` });

  drawHeader(doc, company, logo, INVOICE_TYPE_LABELS[inv.type], [
    ['Número', inv.number ?? 'BORRADOR'],
    ['Fecha de expedición', fmtDate(inv.issueDate) || '—'],
    ['Vencimiento', fmtDate(inv.dueDate) || '—'],
    ...(inv.ticket ? ([['Orden de reparación', inv.ticket.number]] as [string, string][]) : []),
    ['Forma de pago', inv.paymentMethod ? PAYMENT_METHOD_LABELS[inv.paymentMethod] : '—'],
  ]);

  if (isDraft) {
    doc.save();
    doc.rotate(-35, { origin: [300, 420] });
    doc.font('Helvetica-Bold').fontSize(60).fillColor('#e2e8f0').text('BORRADOR', 120, 380, { width: 400, align: 'center' });
    doc.restore();
  }

  // Código QR tributario (VeriFactu) al inicio de la factura.
  const topY = doc.y;
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  let qrBlockHeight = 0;
  if (inv.vfQrUrl && !isDraft) {
    const qr = await qrBuffer(inv.vfQrUrl, 300);
    const size = 34 * 2.8346; // 34 mm
    doc.image(qr, right - size, topY, { width: size, height: size });
    doc.font('Helvetica').fontSize(6.5).fillColor(C.muted).text('QR tributario', right - size, topY + size + 2, { width: size, align: 'center' });
    if (company.verifactuEnabled) {
      doc.font('Helvetica-Bold').fontSize(7).fillColor(C.text).text('VERI*FACTU', right - size, topY + size + 10, { width: size, align: 'center' });
    }
    qrBlockHeight = size + 22;
  }

  doc.y = topY;
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.brand).text('DESTINATARIO', left, doc.y);
  doc.moveDown(0.2);
  doc.font('Helvetica-Bold').fontSize(9).fillColor(C.text).text(inv.customerName, left, doc.y, { width: 300 });
  doc.font('Helvetica').fontSize(8.5);
  for (const l of [
    inv.customerTaxId ? `NIF: ${inv.customerTaxId}` : null,
    inv.customerAddress,
    [inv.customerPostalCode, inv.customerCity].filter(Boolean).join(' '),
    [inv.customerProvince, inv.customerCountry].filter(Boolean).join(', '),
  ]) {
    if (l) doc.text(l, left, doc.y, { width: 300 });
  }
  doc.y = Math.max(doc.y + 6, topY + qrBlockHeight);

  if (inv.type === 'RECTIFICATIVA' && inv.rectifiedInvoice) {
    sectionTitle(doc, 'Factura rectificada');
    keyValues(doc, [
      ['Factura rectificada', `${inv.rectifiedInvoice.number} de ${fmtDate(inv.rectifiedInvoice.issueDate)}`],
      ['Motivo', inv.rectificationReason],
    ]);
  }

  sectionTitle(doc, 'Detalle');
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
    inv.lines.map((l) => [
      `${l.description}\n${LINE_TYPE_LABELS[l.type]}`,
      qty(l.quantity.toNumber()),
      formatEUR(l.unitPrice),
      l.discountPct.toNumber() ? pct(l.discountPct.toNumber()) : '',
      pct(l.taxRate.toNumber()),
      formatEUR(l.lineBase),
    ]),
  );

  const totals = calculateTotals(
    inv.lines.map((l) => ({ quantity: l.quantity.toNumber(), unitPrice: l.unitPrice.toNumber(), discountPct: l.discountPct.toNumber(), taxRate: l.taxRate.toNumber() })),
    inv.globalDiscountPct.toNumber(),
  );

  // Desglose por tipo impositivo (obligatorio en factura completa).
  sectionTitle(doc, 'Desglose de impuestos');
  table(
    doc,
    [
      { header: 'Tipo IVA', width: 25 },
      { header: 'Base imponible', width: 25, align: 'right' },
      { header: 'Cuota', width: 25, align: 'right' },
      { header: 'Total', width: 25, align: 'right' },
    ],
    totals.breakdown.map((b) => [pct(b.rate), formatEUR(b.base), formatEUR(b.tax), formatEUR(b.base + b.tax)]),
  );

  totalsBlock(doc, [
    ['Subtotal', formatEUR(totals.subtotal)],
    ...(totals.discountTotal ? ([['Descuentos', `-${formatEUR(totals.discountTotal)}`]] as [string, string][]) : []),
    ['Base imponible', formatEUR(totals.taxBase)],
    ['Total IVA', formatEUR(totals.taxTotal)],
    ['TOTAL FACTURA', formatEUR(totals.total), true],
  ]);

  sectionTitle(doc, 'Pago');
  keyValues(doc, [
    ['Estado', inv.total.toNumber() < 0 ? 'Abono a favor del cliente' : PAYMENT_STATUS_LABELS[inv.paymentStatus]],
    ...(inv.total.toNumber() < 0 ? [] : ([['Cobrado', formatEUR(inv.paidAmount)]] as [string, string][])),
    ['Forma de pago', inv.paymentMethod ? PAYMENT_METHOD_LABELS[inv.paymentMethod] : null],
    ['IBAN', inv.paymentMethod === 'TRANSFERENCIA' || inv.paymentMethod === 'DOMICILIACION' ? company.iban : undefined],
  ]);

  if (inv.notes) {
    sectionTitle(doc, 'Observaciones');
    paragraph(doc, inv.notes);
  }
  if (inv.vfHash && !isDraft) {
    paragraph(doc, `Huella del registro de facturación: ${inv.vfHash}`, { size: 6.5, color: C.muted });
  }

  drawFooters(doc, company.invoiceFooter ?? `${company.legalName} · NIF ${company.taxId}`);
  return { buffer: await toBuffer(doc), filename: `Factura-${inv.number ?? 'borrador-' + inv.id.slice(-6)}.pdf` };
}
