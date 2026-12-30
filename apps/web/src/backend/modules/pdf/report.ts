import type { Ctx } from '../../core/context';
import { fmtDateTime } from '../../core/labels';
import { getCompany } from '../shared';
import { createDoc, drawFooters, drawHeader, finish, keyValues, loadLogo, sectionTitle, table, type Column } from './base';

export interface ReportSection {
  title: string;
  summary?: [string, string][];
  columns?: Column[];
  rows?: string[][];
}

/** Informe tabular genérico (listados, cierres, estadísticas). */
export async function renderReportPdf(ctx: Ctx, title: string, meta: [string, string][], sections: ReportSection[]) {
  const company = await getCompany(ctx);
  const logo = await loadLogo(ctx);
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
  return (await finish(doc, 'informe.pdf')).blob;
}
