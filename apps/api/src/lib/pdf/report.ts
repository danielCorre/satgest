import { getCompany } from '../company.js';
import { fmtDateTime } from '../labels.js';
import { createDoc, drawFooters, drawHeader, keyValues, loadLogo, sectionTitle, table, toBuffer, type Column } from './base.js';

export interface ReportSection {
  title: string;
  summary?: [string, string][];
  columns?: Column[];
  rows?: string[][];
}

/** Informe tabular genérico (listados, cierres, estadísticas) en A4 horizontal. */
export async function renderReportPdf(title: string, meta: [string, string][], sections: ReportSection[]) {
  const company = await getCompany();
  const logo = await loadLogo(company);
  const doc = createDoc({ size: 'A4', title });
  drawHeader(doc, company, logo, title, [...meta, ['Generado', fmtDateTime(new Date())]]);
  for (const s of sections) {
    sectionTitle(doc, s.title);
    if (s.summary?.length) keyValues(doc, s.summary, 2);
    if (s.columns && s.rows) {
      if (s.rows.length) table(doc, s.columns, s.rows, { fontSize: 7.5 });
      else keyValues(doc, [['', 'Sin datos para el periodo seleccionado']], 1);
    }
  }
  drawFooters(doc, `${company.name} · ${title}`);
  return toBuffer(doc);
}
