import { env } from '../../config/env.js';
import { getCompany } from '../company.js';
import { notFound } from '../errors.js';
import { fmtDate, fmtDateTime, INCIDENT_LABELS, OUTCOME_LABELS, PRIORITY_LABELS, TICKET_STATUS_LABELS } from '../labels.js';
import { formatEUR } from '../money.js';
import { prisma } from '../prisma.js';
import {
  C,
  createDoc,
  drawFooters,
  drawHeader,
  ensureSpace,
  keyValues,
  loadAttachmentBuffer,
  loadLogo,
  MM,
  paragraph,
  qrBuffer,
  sectionTitle,
  signatureBox,
  table,
  toBuffer,
} from './base.js';

async function loadTicket(id: string) {
  const t = await prisma.ticket.findUnique({
    where: { id },
    include: {
      client: true,
      device: { include: { category: true } },
      assignedTech: { select: { name: true } },
      createdBy: { select: { name: true } },
      deliveredBy: { select: { name: true } },
      technicalReport: true,
      tests: { orderBy: { createdAt: 'asc' }, include: { user: { select: { name: true } } } },
      materials: { orderBy: { createdAt: 'asc' } },
      timeEntries: true,
      attachments: { where: { kind: { in: ['FIRMA_RECEPCION', 'FIRMA_ENTREGA'] } }, orderBy: { createdAt: 'desc' } },
      warranty: true,
      branch: true,
    },
  });
  if (!t) throw notFound('Ticket');
  return t;
}

export const ticketQrUrl = (number: string) => `${env.APP_URL}/t/${encodeURIComponent(number)}`;
export const deviceQrUrl = (id: string) => `${env.APP_URL}/d/${encodeURIComponent(id)}`;

/** Resguardo / justificante de depósito del equipo. */
export async function renderReceiptPdf(ticketId: string) {
  const t = await loadTicket(ticketId);
  const company = await getCompany();
  const logo = await loadLogo(company);
  const doc = createDoc({ title: `Resguardo ${t.number}` });

  drawHeader(doc, company, logo, 'Resguardo de depósito', [
    ['Orden de reparación', t.number],
    ['Fecha de entrada', fmtDateTime(t.receivedAt)],
    ['Atendido por', t.createdBy.name],
    ...(t.branch ? ([['Sucursal', t.branch.name]] as [string, string][]) : []),
  ]);

  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const startY = doc.y;
  const qr = await qrBuffer(`${env.APP_URL}/seguimiento?numero=${encodeURIComponent(t.number)}`, 260);
  doc.image(qr, right - 90, startY, { width: 90 });
  doc.font('Helvetica').fontSize(7).fillColor(C.muted).text('Consulte el estado en', right - 120, startY + 94, { width: 120, align: 'center' });
  doc.font('Helvetica').fontSize(7).fillColor(C.accent).text(`${env.APP_URL.replace(/^https?:\/\//, '')}/seguimiento`, right - 120, doc.y, { width: 120, align: 'center' });
  doc.font('Helvetica').fontSize(7.5).fillColor(C.muted).text('Código de consulta', right - 120, doc.y + 4, { width: 120, align: 'center' });
  doc.font('Helvetica-Bold').fontSize(14).fillColor(C.brand).text(t.trackingCode, right - 120, doc.y, { width: 120, align: 'center', characterSpacing: 2 });

  doc.y = startY;
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.brand).text('CLIENTE', left, doc.y);
  doc.moveDown(0.2);
  const c = t.client;
  doc.font('Helvetica-Bold').fontSize(9).fillColor(C.text).text(`${c.name} (${c.code})`, left, doc.y, { width: 330 });
  doc.font('Helvetica').fontSize(8.5);
  for (const l of [c.taxId ? `NIF: ${c.taxId}` : null, [c.address, c.postalCode, c.city].filter(Boolean).join(', '), [c.phone, c.email].filter(Boolean).join(' · ')]) {
    if (l) doc.text(l, left, doc.y, { width: 330 });
  }
  doc.y = Math.max(doc.y + 8, startY + 150);

  const d = t.device;
  sectionTitle(doc, 'Equipo recibido');
  keyValues(doc, [
    ['Tipo', d.category.name],
    ['Marca / modelo', `${d.brand} ${d.model}`],
    ['Nº de serie', d.serialNumber],
    ['Nº de inventario', d.inventoryNumber],
    ['Accesorios entregados', t.accessoriesReceived],
    ['Estado de conservación', t.conservationState],
  ]);

  sectionTitle(doc, 'Incidencia');
  keyValues(doc, [
    ['Tipo de incidencia', INCIDENT_LABELS[t.incidentType]],
    ['Prioridad', PRIORITY_LABELS[t.priority]],
    ['Fecha estimada', t.estimatedDate ? fmtDate(t.estimatedDate) : 'A determinar tras el diagnóstico'],
    ['Importe autorizado sin presupuesto', t.authorizedAmount ? formatEUR(t.authorizedAmount) : 'Ninguno (se enviará presupuesto)'],
    ['Copia de seguridad de datos', t.dataBackupRequested ? 'Solicitada por el cliente' : 'No solicitada'],
    ['Código de acceso facilitado', t.accessCodeEnc ? 'Sí (almacenado cifrado)' : 'No'],
  ]);
  paragraph(doc, `Avería declarada: ${t.problemDescription}`);
  if (t.publicNotes) paragraph(doc, `Observaciones: ${t.publicNotes}`);

  sectionTitle(doc, 'Condiciones de depósito');
  paragraph(doc, company.receptionConditions, { size: 7.3, color: C.muted });
  paragraph(doc, company.privacyNotice, { size: 6.8, color: C.muted });

  ensureSpace(doc, 85);
  const sigY = doc.y + 4;
  const sig = await loadAttachmentBuffer(t.attachments.find((a) => a.kind === 'FIRMA_RECEPCION')?.id);
  signatureBox(doc, left, sigY, 240, 'Firma del cliente (conforme con las condiciones)', sig);
  signatureBox(doc, right - 240, sigY, 240, `Recibido por ${company.name}`, null, t.createdBy.name);
  doc.y = sigY + 78;

  drawFooters(doc, `Conserve este resguardo: será necesario para retirar el equipo. ${company.name} · ${company.phone ?? ''}`);
  return { buffer: await toBuffer(doc), filename: `Resguardo-${t.number}.pdf` };
}

/** Etiqueta adhesiva de recepción para identificar el equipo en el taller. */
export async function renderTicketLabelPdf(ticketId: string, copies = 1) {
  const t = await loadTicket(ticketId);
  const company = await getCompany();
  const w = company.labelWidthMm * MM;
  const h = company.labelHeightMm * MM;
  const doc = createDoc({ size: [w, h], margin: 0, title: `Etiqueta ${t.number}` });
  const qr = await qrBuffer(ticketQrUrl(t.number), 200);
  const pad = 2.5 * MM;
  const qrSize = h - pad * 2;

  for (let i = 0; i < Math.max(1, Math.min(copies, 10)); i++) {
    if (i > 0) doc.addPage({ size: [w, h], margin: 0 });
    doc.image(qr, pad, pad, { width: qrSize, height: qrSize });
    const x = pad * 2 + qrSize;
    const tw = w - x - pad;
    const fs = Math.max(6, Math.min(13, h / 8));
    doc.font('Helvetica-Bold').fontSize(fs).fillColor('#000').text(t.number, x, pad, { width: tw, lineBreak: false });
    doc.font('Helvetica').fontSize(fs * 0.62);
    doc.text(t.client.name, x, doc.y + 1, { width: tw, height: fs, ellipsis: true, lineBreak: false });
    doc.text(`${t.device.brand} ${t.device.model}`, x, doc.y + 1, { width: tw, height: fs, ellipsis: true, lineBreak: false });
    doc.text(`S/N: ${t.device.serialNumber ?? '—'}`, x, doc.y + 1, { width: tw, height: fs, ellipsis: true, lineBreak: false });
    doc.text(`Entrada: ${fmtDate(t.receivedAt)}  ·  ${PRIORITY_LABELS[t.priority]}`, x, doc.y + 1, { width: tw, height: fs, ellipsis: true, lineBreak: false });
  }
  return { buffer: await toBuffer(doc), filename: `Etiqueta-${t.number}.pdf` };
}

/** Etiqueta de identificación permanente del equipo (inventario). */
export async function renderDeviceLabelPdf(deviceId: string) {
  const d = await prisma.device.findUnique({ where: { id: deviceId }, include: { client: true, category: true } });
  if (!d) throw notFound('Equipo');
  const company = await getCompany();
  const w = company.labelWidthMm * MM;
  const h = company.labelHeightMm * MM;
  const doc = createDoc({ size: [w, h], margin: 0, title: `Etiqueta equipo` });
  const pad = 2.5 * MM;
  const qrSize = h - pad * 2;
  doc.image(await qrBuffer(deviceQrUrl(d.id), 200), pad, pad, { width: qrSize, height: qrSize });
  const x = pad * 2 + qrSize;
  const tw = w - x - pad;
  const fs = Math.max(6, Math.min(12, h / 8));
  doc.font('Helvetica-Bold').fontSize(fs).fillColor('#000').text(`${d.brand} ${d.model}`, x, pad, { width: tw, height: fs * 1.2, ellipsis: true, lineBreak: false });
  doc.font('Helvetica').fontSize(fs * 0.65);
  doc.text(d.category.name, x, doc.y + 1, { width: tw, lineBreak: false });
  doc.text(`S/N: ${d.serialNumber ?? '—'}`, x, doc.y + 1, { width: tw, lineBreak: false });
  if (d.inventoryNumber) doc.text(`Inv.: ${d.inventoryNumber}`, x, doc.y + 1, { width: tw, lineBreak: false });
  doc.text(d.client.name, x, doc.y + 1, { width: tw, height: fs, ellipsis: true, lineBreak: false });
  doc.font('Helvetica').fontSize(fs * 0.55).fillColor('#444').text(`${company.name} ${company.phone ?? ''}`, x, h - pad - fs * 0.6, { width: tw, lineBreak: false });
  return { buffer: await toBuffer(doc), filename: `Etiqueta-equipo-${d.serialNumber ?? d.id.slice(-6)}.pdf` };
}

/** Justificante de entrega con firma del cliente y garantía. */
export async function renderDeliveryPdf(ticketId: string) {
  const t = await loadTicket(ticketId);
  const company = await getCompany();
  const logo = await loadLogo(company);
  const doc = createDoc({ title: `Entrega ${t.number}` });

  drawHeader(doc, company, logo, 'Justificante de entrega', [
    ['Orden de reparación', t.number],
    ['Fecha de entrada', fmtDate(t.receivedAt)],
    ['Fecha de entrega', fmtDateTime(t.deliveredAt) || '—'],
    ['Entregado por', t.deliveredBy?.name ?? '—'],
  ]);

  sectionTitle(doc, 'Cliente y equipo');
  keyValues(doc, [
    ['Cliente', `${t.client.name} (${t.client.code})`],
    ['NIF', t.client.taxId],
    ['Equipo', `${t.device.category.name} · ${t.device.brand} ${t.device.model}`],
    ['Nº de serie', t.device.serialNumber],
    ['Accesorios devueltos', t.accessoriesReceived],
    ['Resultado', t.outcome ? OUTCOME_LABELS[t.outcome] : TICKET_STATUS_LABELS[t.status]],
  ]);

  const r = t.technicalReport;
  if (r) {
    sectionTitle(doc, 'Trabajo realizado');
    keyValues(doc, [
      ['Diagnóstico', r.diagnosis],
      ['Solución aplicada', r.solution],
      ['Componentes sustituidos', r.replacedComponents],
      ['Resultado final', r.finalResult],
      ['Recomendaciones', r.recommendations],
    ], 1);
  }
  if (t.materials.length) {
    sectionTitle(doc, 'Materiales y repuestos');
    table(doc, [{ header: 'Descripción', width: 80 }, { header: 'Cant.', width: 20, align: 'right' }], t.materials.map((m) => [m.description, String(m.quantity)]));
  }
  if (t.warranty) {
    sectionTitle(doc, 'Garantía de la reparación');
    keyValues(doc, [
      ['Desde', fmtDate(t.warranty.startDate)],
      ['Hasta', fmtDate(t.warranty.endDate)],
      ['Condiciones', t.warranty.terms],
    ], 1);
  }
  sectionTitle(doc, 'Conformidad');
  paragraph(doc, company.deliveryConditions, { size: 7.5, color: C.muted });

  ensureSpace(doc, 90);
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const sigY = doc.y + 4;
  const sig = await loadAttachmentBuffer(t.attachments.find((a) => a.kind === 'FIRMA_ENTREGA')?.id);
  signatureBox(
    doc,
    left,
    sigY,
    260,
    'Recibí conforme (firma del cliente)',
    sig,
    [t.deliveredToName, t.deliveredToDocument].filter(Boolean).join(' · '),
  );
  signatureBox(doc, right - 220, sigY, 220, `Por ${company.name}`, null, t.deliveredBy?.name ?? '');
  doc.y = sigY + 78;
  if (t.deliveryNotes) paragraph(doc, `Notas de entrega: ${t.deliveryNotes}`);

  drawFooters(doc, `${company.legalName} · NIF ${company.taxId}`);
  return { buffer: await toBuffer(doc), filename: `Entrega-${t.number}.pdf` };
}

/** Informe técnico completo de la intervención. */
export async function renderTechReportPdf(ticketId: string) {
  const t = await loadTicket(ticketId);
  const company = await getCompany();
  const logo = await loadLogo(company);
  const doc = createDoc({ title: `Informe técnico ${t.number}` });

  drawHeader(doc, company, logo, 'Informe técnico', [
    ['Orden de reparación', t.number],
    ['Fecha de entrada', fmtDate(t.receivedAt)],
    ['Técnico', t.assignedTech?.name ?? '—'],
    ['Estado', TICKET_STATUS_LABELS[t.status]],
  ]);

  sectionTitle(doc, 'Equipo');
  keyValues(doc, [
    ['Cliente', t.client.name],
    ['Equipo', `${t.device.category.name} · ${t.device.brand} ${t.device.model}`],
    ['Nº de serie', t.device.serialNumber],
    ['Incidencia', INCIDENT_LABELS[t.incidentType]],
  ]);
  paragraph(doc, `Avería declarada por el cliente: ${t.problemDescription}`);

  const r = t.technicalReport;
  sectionTitle(doc, 'Ficha técnica');
  keyValues(
    doc,
    [
      ['Problema detectado', r?.detectedProblem],
      ['Causa', r?.cause],
      ['Diagnóstico', r?.diagnosis ?? t.initialDiagnosis],
      ['Solución aplicada', r?.solution],
      ['Componentes sustituidos', r?.replacedComponents],
      ['Pruebas de funcionamiento', r?.testsSummary],
      ['Resultado final', r?.finalResult],
      ['Recomendaciones', r?.recommendations],
    ],
    1,
  );

  if (t.tests.length) {
    sectionTitle(doc, 'Pruebas realizadas');
    table(
      doc,
      [
        { header: 'Fecha', width: 18 },
        { header: 'Prueba', width: 50 },
        { header: 'Resultado', width: 12 },
        { header: 'Técnico', width: 20 },
      ],
      t.tests.map((x) => [fmtDateTime(x.createdAt), x.description + (x.notes ? `\n${x.notes}` : ''), x.passed ? 'Correcta' : 'Fallida', x.user.name]),
    );
  }
  if (t.materials.length) {
    sectionTitle(doc, 'Materiales utilizados');
    table(doc, [{ header: 'Descripción', width: 80 }, { header: 'Cant.', width: 20, align: 'right' }], t.materials.map((m) => [m.description, String(m.quantity)]));
  }
  const minutes = t.timeEntries.reduce((s, e) => s + e.minutes, 0);
  if (minutes) paragraph(doc, `Tiempo total de intervención: ${Math.floor(minutes / 60)} h ${minutes % 60} min`, { bold: true });

  drawFooters(doc, `${company.name} · Informe generado el ${fmtDateTime(new Date())}`);
  return { buffer: await toBuffer(doc), filename: `Informe-tecnico-${t.number}.pdf` };
}
