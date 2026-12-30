import { Router } from 'express';
import { z } from 'zod';
import { sendExport, sendPdf } from '../../lib/export.js';
import { query } from '../../lib/http.js';
import { fmtDate, INCIDENT_LABELS, OUTCOME_LABELS, PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, TICKET_STATUS_LABELS } from '../../lib/labels.js';
import { calculateTotals, formatEUR } from '../../lib/money.js';
import { renderReportPdf } from '../../lib/pdf/report.js';
import { prisma } from '../../lib/prisma.js';
import { can, requirePermission } from '../../middleware/auth.js';
import { computeStats } from '../dashboard/service.js';
import { periodSchema, resolvePeriod } from '../dashboard/routes.js';

export const reportsRouter = Router();
reportsRouter.use(requirePermission('reports.view', 'dashboard.financial'));

const fmtH = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
const periodMeta = (from: Date, to: Date): [string, string][] => [['Periodo', `${fmtDate(from)} - ${fmtDate(to)}`]];

/** Informe de actividad del servicio técnico. */
reportsRouter.get('/activity.pdf', async (req, res) => {
  const q = query(req, periodSchema);
  const { from, to } = resolvePeriod(q);
  const stats = await computeStats({ from, to, techId: q.techId, branchId: q.branchId, includeFinancial: can(req, 'dashboard.financial') });
  const tickets = await prisma.ticket.findMany({
    where: { receivedAt: { gte: from, lte: to }, assignedTechId: q.techId, branchId: q.branchId },
    orderBy: { receivedAt: 'asc' },
    include: { client: { select: { name: true } }, device: { select: { brand: true, model: true } }, assignedTech: { select: { name: true } } },
    take: 5000,
  });
  const pdf = await renderReportPdf('Informe de actividad', periodMeta(from, to), [
    {
      title: 'Resumen del periodo',
      summary: [
        ['Tickets recibidos', String(stats.periodStats.created)],
        ['Reparaciones finalizadas', String(stats.periodStats.repaired)],
        ['Equipos entregados', String(stats.periodStats.delivered)],
        ['Clientes nuevos', String(stats.periodStats.newClients)],
        ['Tiempo medio de reparación', stats.periodStats.avgRepairDays != null ? `${stats.periodStats.avgRepairDays.toFixed(1)} días` : '—'],
        ['Reparaciones satisfactorias', stats.periodStats.successRate != null ? `${(stats.periodStats.successRate * 100).toFixed(1)} %` : '—'],
        ['Tickets abiertos (actual)', String(stats.kpis.openTickets)],
        ['Tickets atrasados (actual)', String(stats.kpis.overdue)],
        ...(stats.financial
          ? ([
              ['Facturación (total)', formatEUR(stats.financial.billingTotal)],
              ['Base imponible', formatEUR(stats.financial.billingBase)],
              ['Pendiente de cobro', formatEUR(stats.financial.pendingCollection)],
              ['Presupuestos pendientes', formatEUR(stats.financial.quotesPendingAmount)],
            ] as [string, string][])
          : []),
      ],
    },
    {
      title: 'Reparaciones por categoría',
      columns: [{ header: 'Categoría', width: 70 }, { header: 'Tickets', width: 30, align: 'right' }],
      rows: stats.byCategory.map((c) => [c.name, String(c.count)]),
    },
    {
      title: 'Técnicos',
      columns: [
        { header: 'Técnico', width: 40 },
        { header: 'Abiertos', width: 15, align: 'right' },
        { header: 'Reparados', width: 15, align: 'right' },
        { header: 'Horas registradas', width: 30, align: 'right' },
      ],
      rows: stats.technicians.map((t) => [t.name, String(t.open), String(t.repaired), fmtH(t.minutes)]),
    },
    {
      title: 'Detalle de tickets recibidos',
      columns: [
        { header: 'Ticket', width: 16 },
        { header: 'Entrada', width: 11 },
        { header: 'Cliente', width: 22 },
        { header: 'Equipo', width: 20 },
        { header: 'Estado', width: 17 },
        { header: 'Técnico', width: 14 },
      ],
      rows: tickets.map((t) => [t.number, fmtDate(t.receivedAt), t.client.name, `${t.device.brand} ${t.device.model}`, TICKET_STATUS_LABELS[t.status], t.assignedTech?.name ?? '—']),
    },
  ]);
  sendPdf(res, pdf, `Informe-actividad-${fmtDate(from).replace(/\//g, '-')}.pdf`);
});

/** Informe de facturación con desglose de IVA y formas de cobro. */
reportsRouter.get('/billing.pdf', requirePermission('dashboard.financial'), async (req, res) => {
  const q = query(req, periodSchema);
  const { from, to } = resolvePeriod(q);
  const invoices = await prisma.invoice.findMany({
    where: { status: { not: 'BORRADOR' }, issueDate: { gte: from, lte: to } },
    orderBy: [{ issueDate: 'asc' }, { number: 'asc' }],
    include: { lines: true, payments: true },
  });
  const breakdown = new Map<number, { base: number; tax: number }>();
  for (const inv of invoices) {
    const t = calculateTotals(
      inv.lines.map((l) => ({ quantity: l.quantity.toNumber(), unitPrice: l.unitPrice.toNumber(), discountPct: l.discountPct.toNumber(), taxRate: l.taxRate.toNumber() })),
      inv.globalDiscountPct.toNumber(),
    );
    for (const b of t.breakdown) {
      const cur = breakdown.get(b.rate) ?? { base: 0, tax: 0 };
      breakdown.set(b.rate, { base: cur.base + b.base, tax: cur.tax + b.tax });
    }
  }
  const byMethod = new Map<string, number>();
  for (const inv of invoices) for (const p of inv.payments) byMethod.set(p.method, (byMethod.get(p.method) ?? 0) + p.amount.toNumber());
  const sum = (k: 'total' | 'taxBase' | 'taxTotal' | 'paidAmount') => invoices.reduce((s, i) => s + i[k].toNumber(), 0);

  const pdf = await renderReportPdf('Informe de facturación', periodMeta(from, to), [
    {
      title: 'Totales',
      summary: [
        ['Nº de facturas', String(invoices.length)],
        ['Base imponible', formatEUR(sum('taxBase'))],
        ['Cuota de IVA', formatEUR(sum('taxTotal'))],
        ['Total facturado', formatEUR(sum('total'))],
        ['Cobrado', formatEUR(sum('paidAmount'))],
        ['Pendiente', formatEUR(sum('total') - sum('paidAmount'))],
      ],
    },
    {
      title: 'Desglose por tipo de IVA',
      columns: [{ header: 'Tipo', width: 25 }, { header: 'Base imponible', width: 25, align: 'right' }, { header: 'Cuota', width: 25, align: 'right' }, { header: 'Total', width: 25, align: 'right' }],
      rows: [...breakdown.entries()].sort((a, b) => b[0] - a[0]).map(([rate, v]) => [`${rate} %`, formatEUR(v.base), formatEUR(v.tax), formatEUR(v.base + v.tax)]),
    },
    {
      title: 'Cobros por forma de pago',
      columns: [{ header: 'Forma de pago', width: 60 }, { header: 'Importe', width: 40, align: 'right' }],
      rows: [...byMethod.entries()].map(([m, v]) => [PAYMENT_METHOD_LABELS[m as keyof typeof PAYMENT_METHOD_LABELS], formatEUR(v)]),
    },
    {
      title: 'Libro de facturas emitidas',
      columns: [
        { header: 'Número', width: 15 },
        { header: 'Fecha', width: 11 },
        { header: 'Cliente', width: 26 },
        { header: 'NIF', width: 12 },
        { header: 'Base', width: 12, align: 'right' },
        { header: 'IVA', width: 11, align: 'right' },
        { header: 'Total', width: 13, align: 'right' },
      ],
      rows: invoices.map((i) => [i.number ?? '', fmtDate(i.issueDate), i.customerName, i.customerTaxId ?? '', formatEUR(i.taxBase), formatEUR(i.taxTotal), formatEUR(i.total)]),
    },
  ]);
  sendPdf(res, pdf, `Informe-facturacion-${fmtDate(from).replace(/\//g, '-')}.pdf`);
});

/** Informe de inventario: valoración y productos bajo mínimos. */
reportsRouter.get('/inventory.pdf', requirePermission('inventory.view'), async (_req, res) => {
  const products = await prisma.product.findMany({ where: { active: true }, orderBy: [{ category: 'asc' }, { name: 'asc' }] });
  const value = products.reduce((s, p) => s + p.stock * p.purchasePrice.toNumber(), 0);
  const low = products.filter((p) => p.minStock > 0 && p.stock <= p.minStock);
  const pdf = await renderReportPdf('Informe de inventario', [['Fecha', fmtDate(new Date())]], [
    { title: 'Resumen', summary: [['Referencias activas', String(products.length)], ['Unidades en stock', String(products.reduce((s, p) => s + p.stock, 0))], ['Valoración (precio de compra)', formatEUR(value)], ['Bajo stock mínimo', String(low.length)]] },
    {
      title: 'Productos bajo mínimos',
      columns: [{ header: 'Código', width: 15 }, { header: 'Producto', width: 45 }, { header: 'Stock', width: 13, align: 'right' }, { header: 'Mínimo', width: 13, align: 'right' }, { header: 'Ubicación', width: 14 }],
      rows: low.map((p) => [p.code, p.name, String(p.stock), String(p.minStock), p.location ?? '']),
    },
    {
      title: 'Existencias',
      columns: [{ header: 'Código', width: 13 }, { header: 'Producto', width: 37 }, { header: 'Categoría', width: 15 }, { header: 'Stock', width: 9, align: 'right' }, { header: 'P. compra', width: 13, align: 'right' }, { header: 'Valor', width: 13, align: 'right' }],
      rows: products.map((p) => [p.code, p.name, p.category ?? '', String(p.stock), formatEUR(p.purchasePrice), formatEUR(p.stock * p.purchasePrice.toNumber())]),
    },
  ]);
  sendPdf(res, pdf, 'Informe-inventario.pdf');
});

/** Exportación detallada de reparaciones cerradas (Excel/CSV) para análisis. */
reportsRouter.get('/repairs', async (req, res) => {
  const q = query(req, periodSchema.extend({ format: z.enum(['csv', 'xlsx']).default('xlsx') }));
  const { from, to } = resolvePeriod(q);
  const rows = await prisma.ticket.findMany({
    where: { OR: [{ deliveredAt: { gte: from, lte: to } }, { closedAt: { gte: from, lte: to } }], assignedTechId: q.techId, branchId: q.branchId },
    orderBy: { deliveredAt: 'asc' },
    include: {
      client: { select: { name: true } },
      device: { include: { category: true } },
      assignedTech: { select: { name: true } },
      timeEntries: { select: { minutes: true } },
      materials: { select: { quantity: true, unitCost: true, unitPrice: true } },
      invoices: { where: { status: { not: 'BORRADOR' } }, select: { taxBase: true } },
    },
  });
  await sendExport(res, q.format, 'reparaciones', [
    { header: 'Ticket', value: (t) => t.number },
    { header: 'Entrada', value: (t) => t.receivedAt },
    { header: 'Entrega', value: (t) => t.deliveredAt },
    { header: 'Días', value: (t) => (t.deliveredAt ? Math.round(((t.deliveredAt.getTime() - t.receivedAt.getTime()) / 86_400_000) * 10) / 10 : null) },
    { header: 'Cliente', value: (t) => t.client.name, width: 28 },
    { header: 'Categoría', value: (t) => t.device.category.name },
    { header: 'Equipo', value: (t) => `${t.device.brand} ${t.device.model}` },
    { header: 'Incidencia', value: (t) => INCIDENT_LABELS[t.incidentType] },
    { header: 'Resultado', value: (t) => (t.outcome ? OUTCOME_LABELS[t.outcome] : TICKET_STATUS_LABELS[t.status]) },
    { header: 'Técnico', value: (t) => t.assignedTech?.name },
    { header: 'Minutos', value: (t) => t.timeEntries.reduce((s, e) => s + e.minutes, 0) },
    { header: 'Coste materiales', value: (t) => t.materials.reduce((s, m) => s + m.quantity * m.unitCost.toNumber(), 0), money: true },
    { header: 'Facturado (base)', value: (t) => t.invoices.reduce((s, i) => s + i.taxBase.toNumber(), 0), money: true },
    { header: 'Garantía', value: (t) => t.isWarranty },
  ], rows);
});

/** Estado de cobros pendientes. */
reportsRouter.get('/receivables', requirePermission('dashboard.financial'), async (req, res) => {
  const q = query(req, z.object({ format: z.enum(['csv', 'xlsx']).default('xlsx') }));
  const rows = await prisma.invoice.findMany({ where: { status: 'EMITIDA', paymentStatus: { not: 'PAGADA' }, total: { gt: 0 } }, orderBy: { dueDate: 'asc' } });
  await sendExport(res, q.format, 'cobros-pendientes', [
    { header: 'Factura', value: (i) => i.number },
    { header: 'Fecha', value: (i) => i.issueDate },
    { header: 'Vencimiento', value: (i) => i.dueDate },
    { header: 'Cliente', value: (i) => i.customerName, width: 30 },
    { header: 'Total', value: (i) => i.total.toNumber(), money: true },
    { header: 'Cobrado', value: (i) => i.paidAmount.toNumber(), money: true },
    { header: 'Pendiente', value: (i) => i.total.toNumber() - i.paidAmount.toNumber(), money: true },
    { header: 'Estado', value: (i) => PAYMENT_STATUS_LABELS[i.paymentStatus] },
    { header: 'Vencida', value: (i) => !!i.dueDate && i.dueDate < new Date() },
  ], rows);
});
