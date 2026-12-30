import ExcelJS from 'exceljs';
import type { Response } from 'express';

export interface ExportColumn<T> {
  header: string;
  value: (row: T) => string | number | Date | boolean | null | undefined;
  width?: number;
  money?: boolean;
}

/** Evita la inyección de fórmulas al abrir el CSV/Excel en una hoja de cálculo. */
const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString().replace('T', ' ').slice(0, 16) : typeof v === 'number' ? String(v).replace('.', ',') : typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v);
  if (typeof v === 'string') s = safe(s);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function sendExport<T>(res: Response, format: 'csv' | 'xlsx', name: string, columns: ExportColumn<T>[], rows: T[]) {
  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `${name}-${stamp}.${format}`;
  if (format === 'csv') {
    const lines = [columns.map((c) => csvCell(c.header)).join(';'), ...rows.map((r) => columns.map((c) => csvCell(c.value(r))).join(';'))];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send('﻿' + lines.join('\r\n'));
    return;
  }
  const wb = new ExcelJS.Workbook();
  wb.creator = 'SATGest';
  wb.created = new Date();
  const ws = wb.addWorksheet(name.slice(0, 31));
  ws.columns = columns.map((c, i) => ({ header: c.header, key: `c${i}`, width: c.width ?? Math.max(12, c.header.length + 4) }));
  for (const r of rows) {
    ws.addRow(
      Object.fromEntries(
        columns.map((c, i) => {
          const v = c.value(r);
          return [`c${i}`, typeof v === 'string' ? safe(v) : typeof v === 'boolean' ? (v ? 'Sí' : 'No') : (v ?? null)];
        }),
      ),
    );
  }
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F2A4A' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  columns.forEach((c, i) => {
    if (c.money) ws.getColumn(i + 1).numFmt = '#,##0.00 €';
  });
  const buf = await wb.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(Buffer.from(buf as ArrayBuffer));
}

export function sendPdf(res: Response, buffer: Buffer, filename: string, inline = true) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${encodeURIComponent(filename)}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
}
