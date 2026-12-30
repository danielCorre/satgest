import { Prisma, prisma } from '../../lib/prisma.js';
import { WORKSHOP_STATUSES } from '../tickets/status-machine.js';

export interface StatsFilter {
  from: Date;
  to: Date;
  techId?: string;
  branchId?: string;
}

const ticketSql = (f: StatsFilter, alias = 't') =>
  Prisma.sql`${f.techId ? Prisma.sql`AND ${Prisma.raw(alias)}."assignedTechId" = ${f.techId}` : Prisma.empty} ${f.branchId ? Prisma.sql`AND ${Prisma.raw(alias)}."branchId" = ${f.branchId}` : Prisma.empty}`;

export async function computeStats(f: StatsFilter) {
  const now = new Date();
  const ticketWhere: Prisma.TicketWhereInput = { assignedTechId: f.techId, branchId: f.branchId };
  const period = { gte: f.from, lte: f.to };

  const [
    openTickets,
    pendingDiagnosis,
    inProgress,
    waitingParts,
    pendingPickup,
    pendingQc,
    overdue,
    quotesPending,
    created,
    repaired,
    delivered,
    newClients,
    byStatus,
    byPriority,
  ] = await Promise.all([
    prisma.ticket.count({ where: { ...ticketWhere, status: { notIn: ['ENTREGADO', 'CANCELADO'] } } }),
    prisma.ticket.count({ where: { ...ticketWhere, status: { in: ['RECIBIDO', 'PENDIENTE_DIAGNOSTICO'] } } }),
    prisma.ticket.count({ where: { ...ticketWhere, status: { in: ['EN_DIAGNOSTICO', 'PRESUPUESTO_APROBADO', 'EN_REPARACION', 'EN_PRUEBAS'] } } }),
    prisma.ticket.count({ where: { ...ticketWhere, status: 'PENDIENTE_REPUESTOS' } }),
    prisma.ticket.count({ where: { ...ticketWhere, status: 'PENDIENTE_RECOGIDA' } }),
    prisma.ticket.count({ where: { ...ticketWhere, status: 'REPARADO' } }),
    prisma.ticket.count({ where: { ...ticketWhere, status: { in: WORKSHOP_STATUSES }, estimatedDate: { lt: now } } }),
    prisma.quote.count({ where: { status: { in: ['ENVIADO', 'PENDIENTE_APROBACION'] }, ticket: f.techId || f.branchId ? ticketWhere : undefined } }),
    prisma.ticket.count({ where: { ...ticketWhere, receivedAt: period } }),
    prisma.ticket.count({ where: { ...ticketWhere, repairedAt: period } }),
    prisma.ticket.count({ where: { ...ticketWhere, deliveredAt: period } }),
    prisma.client.count({ where: { createdAt: period, branchId: f.branchId } }),
    prisma.ticket.groupBy({ by: ['status'], where: { ...ticketWhere, status: { notIn: ['ENTREGADO', 'CANCELADO'] } }, _count: true }),
    prisma.ticket.groupBy({ by: ['priority'], where: { ...ticketWhere, status: { notIn: ['ENTREGADO', 'CANCELADO'] } }, _count: true }),
  ]);

  // Tiempo medio de reparación (entrada → entrega) y porcentaje de éxito de los cerrados en el periodo.
  const [closure] = await prisma.$queryRaw<{ avg_days: number | null; closed: bigint; repaired: bigint }[]>`
    SELECT
      AVG(EXTRACT(EPOCH FROM (t."deliveredAt" - t."receivedAt")) / 86400) FILTER (WHERE t."outcome" = 'REPARADO' AND t."deliveredAt" IS NOT NULL)::float AS avg_days,
      COUNT(*) FILTER (WHERE t."outcome" IS NOT NULL) AS closed,
      COUNT(*) FILTER (WHERE t."outcome" = 'REPARADO') AS repaired
    FROM "Ticket" t
    WHERE COALESCE(t."deliveredAt", t."closedAt") BETWEEN ${f.from} AND ${f.to} ${ticketSql(f)}`;
  const closedCount = Number(closure?.closed ?? 0);

  const byCategory = await prisma.$queryRaw<{ name: string; count: bigint }[]>`
    SELECT c."name", COUNT(*) AS count FROM "Ticket" t
    JOIN "Device" d ON d."id" = t."deviceId" JOIN "DeviceCategory" c ON c."id" = d."categoryId"
    WHERE t."receivedAt" BETWEEN ${f.from} AND ${f.to} ${ticketSql(f)}
    GROUP BY c."name" ORDER BY count DESC`;

  const byIncident = await prisma.$queryRaw<{ type: string; count: bigint }[]>`
    SELECT t."incidentType"::text AS type, COUNT(*) AS count FROM "Ticket" t
    WHERE t."receivedAt" BETWEEN ${f.from} AND ${f.to} ${ticketSql(f)}
    GROUP BY t."incidentType" ORDER BY count DESC`;

  const monthly = await prisma.$queryRaw<{ month: Date; created: bigint; delivered: bigint }[]>`
    WITH months AS (SELECT generate_series(date_trunc('month', NOW()) - INTERVAL '11 months', date_trunc('month', NOW()), INTERVAL '1 month') AS month)
    SELECT m.month,
      (SELECT COUNT(*) FROM "Ticket" t WHERE date_trunc('month', t."receivedAt") = m.month ${ticketSql(f)}) AS created,
      (SELECT COUNT(*) FROM "Ticket" t WHERE date_trunc('month', t."deliveredAt") = m.month ${ticketSql(f)}) AS delivered
    FROM months m ORDER BY m.month`;

  const techWorkload = await prisma.$queryRaw<{ id: string; name: string; open: bigint; repaired: bigint; minutes: bigint | null }[]>`
    SELECT u."id", u."name",
      (SELECT COUNT(*) FROM "Ticket" t WHERE t."assignedTechId" = u."id" AND t."status" NOT IN ('ENTREGADO', 'CANCELADO')) AS open,
      (SELECT COUNT(*) FROM "Ticket" t WHERE t."assignedTechId" = u."id" AND t."repairedAt" BETWEEN ${f.from} AND ${f.to}) AS repaired,
      (SELECT SUM(e."minutes") FROM "TimeEntry" e WHERE e."userId" = u."id" AND e."startedAt" BETWEEN ${f.from} AND ${f.to}) AS minutes
    FROM "User" u WHERE u."active" = true AND u."role" IN ('TECNICO', 'RESPONSABLE_TECNICO')
    ${f.techId ? Prisma.sql`AND u."id" = ${f.techId}` : Prisma.empty}
    ORDER BY u."name"`;

  return {
    period: { from: f.from, to: f.to },
    kpis: { openTickets, pendingDiagnosis, inProgress, waitingParts, pendingPickup, pendingQc, overdue, quotesPending },
    periodStats: {
      created,
      repaired,
      delivered,
      newClients,
      avgRepairDays: closure?.avg_days ?? null,
      successRate: closedCount ? Number(closure!.repaired) / closedCount : null,
      closed: closedCount,
    },
    byStatus: byStatus.map((s) => ({ status: s.status, count: s._count })),
    byPriority: byPriority.map((s) => ({ priority: s.priority, count: s._count })),
    byCategory: byCategory.map((c) => ({ name: c.name, count: Number(c.count) })),
    byIncident: byIncident.map((c) => ({ type: c.type, count: Number(c.count) })),
    monthly: monthly.map((m) => ({ month: m.month, created: Number(m.created), delivered: Number(m.delivered) })),
    technicians: techWorkload.map((t) => ({ id: t.id, name: t.name, open: Number(t.open), repaired: Number(t.repaired), minutes: Number(t.minutes ?? 0) })),
  };
}
