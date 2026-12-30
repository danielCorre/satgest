import PDFDocument from 'pdfkit';
import * as pdfkit from 'pdfkit';
import { toBlob } from 'pdfkit/output';
import Helvetica from 'pdfkit/standard-fonts/Helvetica';
import HelveticaBold from 'pdfkit/standard-fonts/HelveticaBold';
import QRCode from 'qrcode';
import type { Ctx } from '../../core/context';
import type { Company } from '../../core/defaults';
import { fileDataUrl } from '../files';
import { companyAddressLines } from '../shared';

// La versión para navegador de pdfkit necesita registrar las fuentes estándar que se usan.
(pdfkit as unknown as { registerStdFonts: (...f: unknown[]) => void }).registerStdFonts(Helvetica, HelveticaBold);

/** Documentos en PDF generados en el navegador (mismo diseño que tenía el servidor). */
export const C = {
  brand: '#9a3412',
  accent: '#c2410c',
  text: '#0f172a',
  muted: '#64748b',
  line: '#cbd5e1',
  zebra: '#f1f5f9',
  green: '#15803d',
  red: '#b91c1c',
};

export type Doc = PDFKit.PDFDocument;

export const MM = 2.8346457;

export function createDoc(opts: { size?: [number, number] | string; margin?: number; title?: string } = {}): Doc {
  return new PDFDocument({
    size: opts.size ?? 'A4',
    margin: opts.margin ?? 40,
    bufferPages: true,
    info: { Title: opts.title ?? 'Documento', Producer: 'SATGest', Creator: 'SATGest' },
  });
}

export async function finish(doc: Doc, filename: string): Promise<{ blob: Blob; filename: string }> {
  const pending = toBlob(doc);
  doc.end();
  return { blob: await pending, filename };
}

/** Logotipo de la empresa (guardado como imagen en los datos públicos). */
export async function loadLogo(ctx: Ctx): Promise<string | null> {
  const { getDoc, doc } = await import('firebase/firestore');
  const s = await getDoc(doc(ctx.db, 'public', 'company')).catch(() => null);
  return (s?.exists() && (s.data().logo as string | null)) || null;
}

export const loadAttachment = (ctx: Ctx, id: string | null | undefined) => fileDataUrl(ctx, id);

export const qrImage = (text: string, width = 240) =>
  QRCode.toDataURL(text, { margin: 0, width, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });

/** Fecha en formato español a partir de un ISO guardado. */
export const d = (s: string | Date | null | undefined) => (s ? new Date(s) : null);

const contentWidth = (doc: Doc) => doc.page.width - doc.page.margins.left - doc.page.margins.right;

/** Cabecera corporativa: logotipo y datos de empresa a la izquierda, título y número a la derecha. */
export function drawHeader(
  doc: Doc,
  company: Company,
  logo: string | null,
  title: string,
  meta: [string, string][],
) {
  const left = doc.page.margins.left;
  const top = doc.page.margins.top;
  const width = contentWidth(doc);
  let y = top;

  if (logo) {
    try {
      doc.image(logo, left, y, { fit: [140, 50] });
      y += 56;
    } catch {
      /* logotipo no válido: se ignora */
    }
  } else {
    doc.font('Helvetica-Bold').fontSize(16).fillColor(C.brand).text(company.name, left, y, { width: 280 });
    y = doc.y + 4;
  }
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.text).text(company.legalName, left, y, { width: 280 });
  doc.font('Helvetica').fontSize(8).fillColor(C.muted);
  const lines = [company.taxId ? `NIF: ${company.taxId}` : '', ...companyAddressLines(company), [company.phone, company.email].filter(Boolean).join(' · '), company.website ?? ''];
  for (const l of lines.filter(Boolean)) doc.text(l, left, doc.y, { width: 280 });
  const leftBottom = doc.y;

  const boxW = 210;
  const boxX = left + width - boxW;
  // El título se reduce hasta caber en una línea (p. ej. "JUSTIFICANTE DE ENTREGA").
  let titleSize = 15;
  doc.font('Helvetica-Bold');
  while (titleSize > 10 && doc.fontSize(titleSize).widthOfString(title.toUpperCase()) > boxW) titleSize -= 0.5;
  doc.fontSize(titleSize).fillColor(C.brand).text(title.toUpperCase(), boxX, top, { width: boxW, align: 'right' });
  let my = doc.y + 6;
  for (const [k, v] of meta) {
    doc.font('Helvetica').fontSize(8.5).fillColor(C.muted).text(k, boxX, my, { width: 90 });
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(C.text).text(v, boxX + 90, my, { width: boxW - 90, align: 'right' });
    my = doc.y + 2;
  }
  const bottom = Math.max(leftBottom, my) + 10;
  doc.moveTo(left, bottom).lineTo(left + width, bottom).lineWidth(1.5).strokeColor(C.brand).stroke();
  doc.y = bottom + 12;
  doc.x = left;
}

export function sectionTitle(doc: Doc, text: string) {
  ensureSpace(doc, 40);
  const left = doc.page.margins.left;
  doc.moveDown(0.4);
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(C.brand).text(text.toUpperCase(), left, doc.y, { characterSpacing: 0.5 });
  const y = doc.y + 2;
  doc.moveTo(left, y).lineTo(left + contentWidth(doc), y).lineWidth(0.5).strokeColor(C.line).stroke();
  doc.y = y + 6;
}

export function ensureSpace(doc: Doc, needed: number) {
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom) doc.addPage();
}

/** Bloque de pares etiqueta/valor en N columnas. */
export function keyValues(doc: Doc, pairs: [string, string | null | undefined][], columns = 2) {
  const left = doc.page.margins.left;
  const colW = contentWidth(doc) / columns;
  const items = pairs.filter(([, v]) => v !== undefined);
  for (let i = 0; i < items.length; i += columns) {
    const row = items.slice(i, i + columns);
    const heights = row.map(([k, v]) => {
      doc.font('Helvetica').fontSize(8);
      const kh = doc.heightOfString(k, { width: 90 });
      doc.font('Helvetica').fontSize(8.5);
      return Math.max(kh, doc.heightOfString(v || '—', { width: colW - 95 }));
    });
    const h = Math.max(...heights, 10) + 3;
    ensureSpace(doc, h);
    const y = doc.y;
    row.forEach(([k, v], idx) => {
      const x = left + idx * colW;
      doc.font('Helvetica').fontSize(8).fillColor(C.muted).text(k, x, y, { width: 90 });
      doc.font('Helvetica').fontSize(8.5).fillColor(C.text).text(v || '—', x + 92, y, { width: colW - 95 });
    });
    doc.y = y + h;
  }
  doc.x = left;
}

export function paragraph(doc: Doc, text: string | null | undefined, opts: { size?: number; color?: string; bold?: boolean } = {}) {
  if (!text) return;
  const left = doc.page.margins.left;
  doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opts.size ?? 8.5).fillColor(opts.color ?? C.text);
  doc.text(text, left, doc.y, { width: contentWidth(doc), align: 'left' });
  doc.moveDown(0.3);
}

export interface Column {
  header: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

/** Tabla con salto de página automático y cabecera repetida. Los anchos son proporcionales. */
export function table(doc: Doc, columns: Column[], rows: string[][], opts: { fontSize?: number } = {}) {
  const left = doc.page.margins.left;
  const total = columns.reduce((s, c) => s + c.width, 0);
  const width = contentWidth(doc);
  const widths = columns.map((c) => (c.width / total) * width);
  const fs = opts.fontSize ?? 8;
  const pad = 4;

  const drawHeaderRow = () => {
    const y = doc.y;
    doc.rect(left, y, width, 16).fill(C.brand);
    let x = left;
    columns.forEach((c, i) => {
      doc.font('Helvetica-Bold').fontSize(fs).fillColor('#ffffff').text(c.header, x + pad, y + 4, { width: widths[i]! - pad * 2, align: c.align ?? 'left' });
      x += widths[i]!;
    });
    doc.y = y + 16;
  };

  ensureSpace(doc, 40);
  drawHeaderRow();
  rows.forEach((row, ri) => {
    doc.font('Helvetica').fontSize(fs);
    const h = Math.max(...row.map((cell, i) => doc.heightOfString(cell || '', { width: widths[i]! - pad * 2 }))) + pad * 2;
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      drawHeaderRow();
    }
    const y = doc.y;
    if (ri % 2 === 1) doc.rect(left, y, width, h).fill(C.zebra);
    let x = left;
    row.forEach((cell, i) => {
      doc.font('Helvetica').fontSize(fs).fillColor(C.text).text(cell || '', x + pad, y + pad, { width: widths[i]! - pad * 2, align: columns[i]!.align ?? 'left' });
      x += widths[i]!;
    });
    doc.y = y + h;
  });
  doc.moveTo(left, doc.y).lineTo(left + width, doc.y).lineWidth(0.5).strokeColor(C.line).stroke();
  doc.x = left;
  doc.moveDown(0.5);
}

/** Pie con numeración de páginas y texto legal opcional. */
export function drawFooters(doc: Doc, text?: string | null) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottomMargin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const left = doc.page.margins.left;
    const width = contentWidth(doc);
    const y = doc.page.height - 30;
    if (text) {
      doc.font('Helvetica').fontSize(6.5).fillColor(C.muted).text(text, left, y - 12, { width: width - 60, height: 20, ellipsis: true });
    }
    doc.font('Helvetica').fontSize(7).fillColor(C.muted).text(`Página ${i + 1} de ${range.count}`, left + width - 80, y, { width: 80, align: 'right' });
    doc.page.margins.bottom = bottomMargin;
  }
}

/** Recuadro de firma, con imagen si existe. */
export function signatureBox(doc: Doc, x: number, y: number, w: number, label: string, image: string | null, caption?: string) {
  doc.rect(x, y, w, 70).lineWidth(0.5).strokeColor(C.line).stroke();
  doc.font('Helvetica').fontSize(7.5).fillColor(C.muted).text(label, x + 6, y + 4, { width: w - 12 });
  if (image) {
    try {
      doc.image(image, x + 10, y + 14, { fit: [w - 20, 44], align: 'center', valign: 'center' });
    } catch {
      /* firma no válida */
    }
  }
  if (caption) doc.font('Helvetica').fontSize(7).fillColor(C.text).text(caption, x + 6, y + 60, { width: w - 12, align: 'right' });
}

export function totalsBlock(doc: Doc, rows: [string, string, boolean?][]) {
  const left = doc.page.margins.left;
  const width = contentWidth(doc);
  const boxW = 230;
  const x = left + width - boxW;
  ensureSpace(doc, rows.length * 16 + 10);
  for (const [label, value, strong] of rows) {
    const y = doc.y;
    if (strong) doc.rect(x, y - 2, boxW, 18).fill(C.brand);
    doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(strong ? 10 : 8.5).fillColor(strong ? '#ffffff' : C.text);
    doc.text(label, x + 6, y + (strong ? 2 : 0), { width: 120 });
    doc.text(value, x + 120, y + (strong ? 2 : 0), { width: boxW - 126, align: 'right' });
    doc.y = y + (strong ? 20 : 14);
  }
  doc.x = left;
}
