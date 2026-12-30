import { Router } from 'express';
import { z } from 'zod';
import { sendExport, sendPdf } from '../../lib/export.js';
import { query } from '../../lib/http.js';
import { fmtDate, INCIDENT_LABELS, OUTCOME_LABELS, TICKET_STATUS_LABELS } from '../../lib/labels.js';
import { renderReportPdf } from '../../lib/pdf/report.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import { computeStats } from '../dashboard/service.js';
import { periodSchema, resolvePeriod } from '../dashboard/routes.js';

export const reportsRouter = Router();
reportsRouter.use(requirePermission('reports.view'));

const fmtH = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
const periodMeta = (from: Date, to: Date): [string, string][] => [['Periodo', `${fmtDate(from)} - ${fmtDate(to)}`]];

/** Informe de actividad del servicio técnico. */
reportsRouter.get('/activity.pdf', async (req, res) => {
  const q = query(req, periodSchema);
  const { from, to } = resolvePeriod(q);
  const stats = await computeStats({ from, to, techId: q.techId, branchId: q.branchId });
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
      materials: { select: { quantity: true } },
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
    { header: 'Materiales usados', value: (t) => t.materials.reduce((s, m) => s + m.quantity, 0) },
    { header: 'Garantía', value: (t) => t.isWarranty },
  ], rows);
});

