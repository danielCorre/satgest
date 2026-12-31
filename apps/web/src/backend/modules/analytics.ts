import { isTechnician } from '../core/permissions';
import { collection, getDocs, limit, orderBy, query as fsQuery, where } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx, Profile } from '../core/context';
import { nowIso, plain } from '../core/db';
import { conflict, notFound } from '../core/errors';
import { matches, paged, paginationSchema, parse, reqStr, sortBy } from '../core/http';
import { fmtDate, INCIDENT_LABELS, OUTCOME_LABELS, TICKET_STATUS_LABELS } from '../core/labels';
import { can, FileResult, Router } from '../core/router';
import { transact } from '../core/tx';
import { normalizeTaxId } from '../core/validators';
import { clientIndex } from './clients';
import { deviceIndex } from './devices';
import { exportRows } from './export';
import { quoteIndex } from './quotes-core';
import { audit, getUsers, logActivity } from './shared';
import { inScope } from './tickets';
import { CLOSED_STATUSES, isOverdue, loadTicket, saveTicket, ticketIndex, WORKSHOP_STATUSES, type TicketSummary } from './tickets-core';

export const periodSchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  techId: z.string().optional(),
  branchId: z.string().optional(),
});

export function resolvePeriod(q: { from?: Date; to?: Date }) {
  const now = new Date();
  const from = q.from ?? new Date(now.getFullYear(), now.getMonth(), 1);
  const to = q.to ? new Date(q.to.getTime() + 86_399_999) : now;
  return { from, to };
}

const inRange = (d: string | null | undefined, from: Date, to: Date) => !!d && new Date(d) >= from && new Date(d) <= to;
const PRIORITY_ORDER: Record<string, number> = { BAJA: 0, NORMAL: 1, ALTA: 2, URGENTE: 3, CRITICA: 4 };

export async function computeStats(ctx: Ctx, f: { from: Date; to: Date; techId?: string; branchId?: string }) {
  const [all, quotes, clients, users] = await Promise.all([ticketIndex(ctx).all(), quoteIndex(ctx).all(), clientIndex(ctx).all(), getUsers(ctx)]);
  const tickets = all.filter((t) => (!f.techId || t.assignedTechId === f.techId) && (!f.branchId || t.branchId === f.branchId));
  const open = tickets.filter((t) => !CLOSED_STATUSES.includes(t.status));
  const count = (s: string[]) => tickets.filter((t) => s.includes(t.status)).length;
  const ids = new Set(tickets.map((t) => t.id));

  const closedInPeriod = tickets.filter((t) => inRange(t.deliveredAt ?? t.closedAt, f.from, f.to));
  const withOutcome = closedInPeriod.filter((t) => t.outcome);
  const repairedDelivered = closedInPeriod.filter((t) => t.outcome === 'REPARADO' && t.deliveredAt);
  const avg = repairedDelivered.length
    ? repairedDelivered.reduce((s, t) => s + (new Date(t.deliveredAt!).getTime() - new Date(t.receivedAt).getTime()) / 86_400_000, 0) / repairedDelivered.length
    : null;

  const group = <K extends string>(rows: TicketSummary[], key: (t: TicketSummary) => K) => {
    const m = new Map<K, number>();
    rows.forEach((t) => m.set(key(t), (m.get(key(t)) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const received = tickets.filter((t) => inRange(t.receivedAt, f.from, f.to));

  const now = new Date();
  const months = Array.from({ length: 12 }, (_, i) => new Date(now.getFullYear(), now.getMonth() - 11 + i, 1));
  const monthKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`;
  const keyOf = (s: string | null) => (s ? monthKey(new Date(s)) : '');

  const techs = users.filter((u) => u.active && isTechnician(u.role) && (!f.techId || u.id === f.techId));
  return {
    period: { from: f.from.toISOString(), to: f.to.toISOString() },
    kpis: {
      openTickets: open.length,
      pendingDiagnosis: count(['RECIBIDO', 'PENDIENTE_DIAGNOSTICO']),
      inProgress: count(['EN_DIAGNOSTICO', 'PRESUPUESTO_APROBADO', 'EN_REPARACION', 'EN_PRUEBAS']),
      waitingParts: count(['PENDIENTE_REPUESTOS']),
      pendingPickup: count(['PENDIENTE_RECOGIDA']),
      pendingQc: count(['REPARADO']),
      overdue: tickets.filter(isOverdue).length,
      quotesPending: quotes.filter((q) => ['ENVIADO', 'PENDIENTE_APROBACION'].includes(q.status) && (!(f.techId || f.branchId) || (q.ticketId && ids.has(q.ticketId)))).length,
    },
    periodStats: {
      created: received.length,
      repaired: tickets.filter((t) => inRange(t.repairedAt, f.from, f.to)).length,
      delivered: tickets.filter((t) => inRange(t.deliveredAt, f.from, f.to)).length,
      newClients: clients.filter((c) => inRange(c.createdAt, f.from, f.to) && (!f.branchId || c.branchId === f.branchId)).length,
      avgRepairDays: avg,
      successRate: withOutcome.length ? withOutcome.filter((t) => t.outcome === 'REPARADO').length / withOutcome.length : null,
      closed: withOutcome.length,
    },
    byStatus: group(open, (t) => t.status).map(([status, count]) => ({ status, count })),
    byPriority: group(open, (t) => t.priority).map(([priority, count]) => ({ priority, count })),
    byCategory: group(received, (t) => t.device.category.name).map(([name, count]) => ({ name, count })),
    byIncident: group(received, (t) => t.incidentType).map(([type, count]) => ({ type, count })),
    monthly: months.map((m) => ({
      month: m.toISOString(),
      created: tickets.filter((t) => keyOf(t.receivedAt) === monthKey(m)).length,
      delivered: tickets.filter((t) => keyOf(t.deliveredAt) === monthKey(m)).length,
    })),
    technicians: sortBy(techs, (u) => u.name.toLowerCase()).map((u) => ({
      id: u.id,
      name: u.name,
      open: all.filter((t) => t.assignedTechId === u.id && !CLOSED_STATUSES.includes(t.status)).length,
      repaired: all.filter((t) => t.assignedTechId === u.id && inRange(t.repairedAt, f.from, f.to)).length,
      minutes: all.reduce((s, t) => s + t.time.filter(([uid, start]) => uid === u.id && inRange(start, f.from, f.to)).reduce((a, [, , m]) => a + m, 0), 0),
    })),
  };
}

const workItem = (t: TicketSummary) => ({
  id: t.id,
  number: t.number,
  status: t.status,
  priority: t.priority,
  estimatedDate: t.estimatedDate,
  receivedAt: t.receivedAt,
  client: { name: t.client.name },
  device: { brand: t.device.brand, model: t.device.model },
  assignedTech: t.assignedTech ? { name: t.assignedTech.name } : null,
});

const fmtH = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;

function auditFilters(q: { entity?: string; entityId?: string; action?: string; userId?: string; from?: Date; to?: Date; q?: string }) {
  const from = q.from?.getTime();
  const to = q.to ? q.to.getTime() + 86_399_999 : undefined;
  return (a: AuditRow) =>
    (!q.entity || a.entity === q.entity) &&
    (!q.entityId || a.entityId === q.entityId) &&
    (!q.action || a.action === q.action) &&
    (!q.userId || a.userId === q.userId) &&
    (from === undefined || new Date(a.createdAt).getTime() >= from) &&
    (to === undefined || new Date(a.createdAt).getTime() <= to) &&
    (!q.q || matches(q.q, a.summary, a.userLabel));
}
interface AuditRow {
  id: string;
  userId: string;
  userLabel: string;
  action: string;
  entity: string;
  entityId: string | null;
  summary: string | null;
  changes: unknown;
  userAgent: string | null;
  createdAt: string;
}

/** Registro de auditoría: los más recientes primero (hasta 5.000 para filtrar en el navegador). */
async function loadAudit(ctx: Ctx, max = 5000): Promise<AuditRow[]> {
  const snap = await getDocs(fsQuery(collection(ctx.db, 'audit'), orderBy('createdAt', 'desc'), limit(max)));
  return snap.docs.map((d) => plain({ id: d.id, ...(d.data() as Omit<AuditRow, 'id'>) }) as AuditRow).map((a) => ({ ...a, ip: null }));
}

export function registerAnalytics(r: Router) {
  // ── Garantías ──
  r.get('/warranties', { perms: ['tickets.view'] }, async ({ ctx, query }) => {
    const q = parse(
      paginationSchema.extend({
        clientId: z.string().optional(),
        deviceId: z.string().optional(),
        state: z.enum(['vigentes', 'caducadas', 'anuladas', 'todas']).default('vigentes'),
      }),
      query,
    );
    const now = new Date();
    let rows = (await ticketIndex(ctx).all())
      .filter((t) => t.warranty)
      .map((t) => ({
        ...t.warranty!,
        ticketId: t.id,
        deviceId: t.deviceId,
        clientId: t.clientId,
        ticket: { id: t.id, number: t.number },
        client: { id: t.client.id, name: t.client.name },
        device: { id: t.device.id, brand: t.device.brand, model: t.device.model, serialNumber: t.device.serialNumber },
        _count: { claims: t.warranty!.claims ?? 0 },
        expired: new Date(t.warranty!.endDate) < now,
      }));
    rows = rows.filter((w) => {
      if (q.clientId && w.clientId !== q.clientId) return false;
      if (q.deviceId && w.deviceId !== q.deviceId) return false;
      if (q.state === 'vigentes' && !(w.status === 'ACTIVA' && !w.expired)) return false;
      if (q.state === 'caducadas' && !(w.status === 'ACTIVA' && w.expired)) return false;
      if (q.state === 'anuladas' && w.status !== 'ANULADA') return false;
      if (q.q && !matches(q.q, w.ticket.number, w.client.name, w.device.serialNumber)) return false;
      return true;
    });
    return paged(sortBy(rows, (w) => w.endDate, 'asc'), q);
  });

  r.post('/warranties/:id/void', { perms: ['tickets.qc', 'tickets.update'] }, async ({ ctx, user, params, body }) => {
    const { reason } = parse(z.object({ reason: reqStr(1000, 'Indique el motivo') }), body);
    const w = await transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t).catch(() => {
        throw notFound('Garantía');
      });
      if (!tk.warranty) throw notFound('Garantía');
      if (tk.warranty.status === 'ANULADA') throw conflict('La garantía ya está anulada');
      tk.warranty = { ...tk.warranty, status: 'ANULADA', voidReason: reason };
      logActivity(t, ctx, tk, 'GARANTIA', `Garantía anulada: ${reason}`, { isPublic: true });
      saveTicket(t, ctx, tk);
      return tk.warranty;
    });
    await audit(ctx, { action: 'ANULAR_GARANTIA', entity: 'Warranty', entityId: w.id, summary: reason });
    return w;
  });

  // ── Panel ──
  r.get('/dashboard', { perms: ['dashboard.view'] }, async ({ ctx, user, query }) => {
    const q = parse(periodSchema, query);
    const { from, to } = resolvePeriod(q);
    // Los técnicos solo ven sus propios indicadores.
    const techId = can(user, 'tickets.viewAll') ? q.techId : user.id;
    return computeStats(ctx, { from, to, techId, branchId: q.branchId });
  });

  r.get('/dashboard/worklists', { perms: ['dashboard.view'] }, async ({ ctx, user }) => {
    const all = await ticketIndex(ctx).all();
    const mine = can(user, 'tickets.viewAll') ? all : all.filter((t) => t.assignedTechId === user.id);
    return {
      overdue: sortBy(mine.filter((t) => WORKSHOP_STATUSES.includes(t.status) && t.estimatedDate && new Date(t.estimatedDate) < new Date()), (t) => t.estimatedDate).slice(0, 10).map(workItem),
      pickup: sortBy(mine.filter((t) => t.status === 'PENDIENTE_RECOGIDA'), (t) => t.updatedAt).slice(0, 10).map(workItem),
      critical: mine
        .filter((t) => ['CRITICA', 'ALTA'].includes(t.priority) && !['ENTREGADO', 'CANCELADO', 'PENDIENTE_RECOGIDA'].includes(t.status))
        .sort((a, b) => (PRIORITY_ORDER[b.priority] ?? 0) - (PRIORITY_ORDER[a.priority] ?? 0) || a.receivedAt.localeCompare(b.receivedAt))
        .slice(0, 10)
        .map(workItem),
      unassigned: sortBy(all.filter((t) => !t.assignedTechId && ['RECIBIDO', 'PENDIENTE_DIAGNOSTICO'].includes(t.status)), (t) => t.receivedAt).slice(0, 10).map(workItem),
    };
  });

  // ── Informes ──
  r.get('/reports/activity.pdf', { perms: ['reports.view'] }, async ({ ctx, query }) => {
    const q = parse(periodSchema, query);
    const { from, to } = resolvePeriod(q);
    const stats = await computeStats(ctx, { from, to, techId: q.techId, branchId: q.branchId });
    const tickets = sortBy(
      (await ticketIndex(ctx).all()).filter((t) => inRange(t.receivedAt, from, to) && (!q.techId || t.assignedTechId === q.techId) && (!q.branchId || t.branchId === q.branchId)),
      (t) => t.receivedAt,
    );
    const { renderReportPdf } = await import('./pdf/report');
    const p = stats.periodStats;
    const blob = await renderReportPdf(ctx, 'Informe de actividad', [['Periodo', `${fmtDate(from)} - ${fmtDate(to)}`]], [
      {
        title: 'Resumen del periodo',
        summary: [
          ['Tickets recibidos', String(p.created)],
          ['Reparaciones finalizadas', String(p.repaired)],
          ['Equipos entregados', String(p.delivered)],
          ['Clientes nuevos', String(p.newClients)],
          ['Tiempo medio de reparación', p.avgRepairDays != null ? `${p.avgRepairDays.toFixed(1)} días` : '—'],
          ['Reparaciones satisfactorias', p.successRate != null ? `${(p.successRate * 100).toFixed(1)} %` : '—'],
          ['Tickets abiertos (actual)', String(stats.kpis.openTickets)],
          ['Tickets atrasados (actual)', String(stats.kpis.overdue)],
        ],
      },
      { title: 'Reparaciones por categoría', columns: [{ header: 'Categoría', width: 70 }, { header: 'Tickets', width: 30, align: 'right' }], rows: stats.byCategory.map((c) => [c.name, String(c.count)]) },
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
        rows: tickets.map((t) => [t.number, fmtDate(new Date(t.receivedAt)), t.client.name, `${t.device.brand} ${t.device.model}`, TICKET_STATUS_LABELS[t.status], t.assignedTech?.name ?? '—']),
      },
    ]);
    return new FileResult(blob, `Informe-actividad-${fmtDate(from).replace(/\//g, '-')}.pdf`);
  });

  r.get('/reports/repairs', { perms: ['reports.view'] }, async ({ ctx, query }) => {
    const q = parse(periodSchema.extend({ format: z.enum(['csv', 'xlsx']).default('xlsx') }), query);
    const { from, to } = resolvePeriod(q);
    const rows = sortBy(
      (await ticketIndex(ctx).all()).filter(
        (t) => (inRange(t.deliveredAt, from, to) || inRange(t.closedAt, from, to)) && (!q.techId || t.assignedTechId === q.techId) && (!q.branchId || t.branchId === q.branchId),
      ),
      (t) => t.deliveredAt,
    );
    return exportRows(q.format, 'reparaciones', [
      { header: 'Ticket', value: (t) => t.number },
      { header: 'Entrada', value: (t) => new Date(t.receivedAt) },
      { header: 'Entrega', value: (t) => (t.deliveredAt ? new Date(t.deliveredAt) : null) },
      { header: 'Días', value: (t) => (t.deliveredAt ? Math.round(((new Date(t.deliveredAt).getTime() - new Date(t.receivedAt).getTime()) / 86_400_000) * 10) / 10 : null) },
      { header: 'Cliente', value: (t) => t.client.name, width: 28 },
      { header: 'Categoría', value: (t) => t.device.category.name },
      { header: 'Equipo', value: (t) => `${t.device.brand} ${t.device.model}` },
      { header: 'Incidencia', value: (t) => INCIDENT_LABELS[t.incidentType] },
      { header: 'Resultado', value: (t) => (t.outcome ? OUTCOME_LABELS[t.outcome] : TICKET_STATUS_LABELS[t.status]) },
      { header: 'Técnico', value: (t) => t.assignedTech?.name },
      { header: 'Minutos', value: (t) => t.time.reduce((s, [, , m]) => s + m, 0) },
      { header: 'Materiales usados', value: (t) => t.materialsQty },
      { header: 'Garantía', value: (t) => t.isWarranty },
    ], rows);
  });

  // ── Buscador global ──
  r.get('/search', { access: 'staff' }, async ({ ctx, user, query }) => {
    const { q } = parse(z.object({ q: z.string().trim().min(2).max(100) }), query);
    const digits = q.replace(/\D/g, '');
    const take = 6;
    const tax = normalizeTaxId(q);
    const [tickets, clients, devices, quotes] = await Promise.all([
      can(user, 'tickets.view') ? ticketIndex(ctx).all() : Promise.resolve([]),
      can(user, 'clients.view') ? clientIndex(ctx).all() : Promise.resolve([]),
      can(user, 'devices.view') ? deviceIndex(ctx).all() : Promise.resolve([]),
      can(user, 'quotes.view') && user.role !== 'TECNICO' ? quoteIndex(ctx).all() : Promise.resolve([]),
    ]);
    return {
      tickets: sortBy(
        tickets.filter(inScope(user)).filter((t) => matches(q, t.number, t.device.serialNumber, t.client.name, t.problemDescription)),
        (t) => t.receivedAt,
        'desc',
      )
        .slice(0, take)
        .map((t) => ({ id: t.id, number: t.number, status: t.status, statusLabel: TICKET_STATUS_LABELS[t.status], client: { name: t.client.name }, device: { brand: t.device.brand, model: t.device.model } })),
      clients: clients
        .filter((c) => matches(q, c.name, c.tradeName, c.email, c.code) || (!!c.taxId && !!tax && c.taxId.includes(tax)) || (digits.length >= 4 && !!c.phone?.replace(/\D/g, '').includes(digits)))
        .slice(0, take)
        .map((c) => ({ id: c.id, code: c.code, name: c.name, phone: c.phone, email: c.email })),
      devices: devices
        .filter((d) => matches(q, d.serialNumber, d.inventoryNumber, d.model))
        .slice(0, take)
        .map((d) => ({ id: d.id, brand: d.brand, model: d.model, serialNumber: d.serialNumber, client: { name: d.client.name } })),
      quotes: sortBy(quotes.filter((x) => matches(q, x.number, x.client.name)), (x) => x.issueDate, 'desc')
        .slice(0, take)
        .map((x) => ({ id: x.id, number: x.number, status: x.status, total: x.total, client: { name: x.client.name } })),
    };
  });

  // ── Auditoría ──
  r.get('/audit/entity/:entity/:id', { perms: ['audit.view'] }, async ({ ctx, params }) => {
    const snap = await getDocs(fsQuery(collection(ctx.db, 'audit'), where('entityId', '==', params.id)));
    const rows = snap.docs.map((d) => plain({ id: d.id, ...(d.data() as Omit<AuditRow, 'id'>) }) as AuditRow).filter((a) => a.entity === params.entity);
    return sortBy(rows, (a) => a.createdAt, 'desc')
      .slice(0, 100)
      .map((a) => ({ id: a.id, action: a.action, summary: a.summary, userLabel: a.userLabel, createdAt: a.createdAt, changes: a.changes }));
  });

  r.get('/audit', { perms: ['audit.view'] }, async ({ ctx, query }) => {
    const q = parse(
      paginationSchema.extend({
        entity: z.string().max(50).optional(),
        entityId: z.string().max(50).optional(),
        action: z.string().max(50).optional(),
        userId: z.string().max(50).optional(),
        from: z.coerce.date().optional(),
        to: z.coerce.date().optional(),
        export: z.enum(['csv', 'xlsx']).optional(),
      }),
      query,
    );
    const all = await loadAudit(ctx, q.export ? 20000 : 5000);
    const rows = all.filter(auditFilters(q));
    if (q.export) {
      return exportRows(q.export, 'auditoria', [
        { header: 'Fecha', value: (a) => new Date(a.createdAt) },
        { header: 'Usuario', value: (a) => a.userLabel, width: 30 },
        { header: 'Acción', value: (a) => a.action },
        { header: 'Entidad', value: (a) => a.entity },
        { header: 'ID', value: (a) => a.entityId },
        { header: 'Detalle', value: (a) => a.summary, width: 40 },
        { header: 'Navegador', value: (a) => a.userAgent, width: 40 },
        { header: 'Cambios', value: (a) => (a.changes ? JSON.stringify(a.changes) : ''), width: 60 },
      ], rows);
    }
    return {
      ...paged(rows, q),
      actions: [...new Set(all.map((a) => a.action))].sort(),
      entities: [...new Set(all.map((a) => a.entity))].sort(),
    };
  });
}

export type { Profile };
export const _now = nowIso;
