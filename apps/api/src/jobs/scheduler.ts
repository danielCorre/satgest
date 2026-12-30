import pg from 'pg';
import { env } from '../config/env.js';
import { getCompany } from '../lib/company.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { createBackup, pruneAutomaticBackups, reconcileBackups } from '../modules/backups/service.js';
import { dispatchMessage, notifyRoles, notifyUsers } from '../modules/notifications/service.js';
import { WORKSHOP_STATUSES } from '../modules/tickets/status-machine.js';

/**
 * Tareas periódicas internas. Se usa un bloqueo consultivo de PostgreSQL para que,
 * con varias instancias de la API, solo una ejecute cada ronda. El bloqueo es de sesión,
 * así que se toma y se libera en una conexión propia (no en el pool de Prisma, donde el
 * bloqueo y el desbloqueo podrían ir por conexiones distintas).
 */
export const SCHEDULER_LOCK_ID = 991_337;
const INTERVAL_MS = 5 * 60_000;

/** Presupuestos enviados cuya validez ha vencido → Caducado. */
export async function expireQuotes() {
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const expired = await prisma.quote.findMany({ where: { status: { in: ['ENVIADO', 'PENDIENTE_APROBACION'] }, validUntil: { lt: today } } });
  for (const q of expired) {
    await prisma.$transaction([
      prisma.quote.update({ where: { id: q.id }, data: { status: 'CADUCADO' } }),
      prisma.quoteEvent.create({ data: { quoteId: q.id, type: 'CADUCADO', comment: 'Caducado automáticamente' } }),
    ]);
    await notifyUsers([q.createdById], 'Presupuesto caducado', q.number, `/presupuestos/${q.id}`);
  }
  return expired.length;
}

/** Avisa al personal de las reparaciones que han superado la fecha estimada. */
export async function flagOverdueTickets() {
  const overdue = await prisma.ticket.findMany({
    where: { status: { in: WORKSHOP_STATUSES }, estimatedDate: { lt: new Date() }, overdueNotifiedAt: null },
    select: { id: true, number: true, assignedTechId: true },
  });
  for (const t of overdue) {
    await prisma.ticket.update({ where: { id: t.id }, data: { overdueNotifiedAt: new Date() } });
    await notifyUsers([t.assignedTechId], 'Reparación fuera de plazo', `${t.number}: actualice la fecha estimada e informe al cliente`, `/tickets/${t.id}`);
  }
  if (overdue.length) {
    await notifyRoles(['RESPONSABLE_TECNICO'], `${overdue.length} reparación(es) fuera de plazo`, overdue.map((t) => t.number).join(', ').slice(0, 300), '/tickets?overdue=true');
  }
  return overdue.length;
}

/** RGPD: elimina los códigos de acceso de equipos ya entregados o cancelados tras el plazo configurado. */
export async function purgeAccessCodes() {
  const company = await getCompany();
  const limit = new Date(Date.now() - company.accessCodeRetentionDays * 86_400_000);
  const tickets = await prisma.ticket.findMany({
    where: { accessCodeEnc: { not: null }, status: { in: ['ENTREGADO', 'CANCELADO'] }, closedAt: { lte: limit } },
    select: { id: true },
  });
  for (const t of tickets) {
    await prisma.$transaction([
      prisma.ticket.update({ where: { id: t.id }, data: { accessCodeEnc: null, accessCodeRemovedAt: new Date() } }),
      prisma.ticketActivity.create({ data: { ticketId: t.id, type: 'SISTEMA', content: 'Código de acceso eliminado automáticamente (plazo de conservación cumplido)' } }),
    ]);
  }
  return tickets.length;
}

export async function cleanupSessions() {
  const old = new Date(Date.now() - 30 * 86_400_000);
  const s = await prisma.session.deleteMany({ where: { OR: [{ expiresAt: { lt: old } }, { revokedAt: { lt: old } }] } });
  const t = await prisma.userToken.deleteMany({ where: { expiresAt: { lt: old } } });
  return s.count + t.count;
}

/** Reintenta los envíos fallidos (máximo 5 intentos en 48 h). */
export async function retryFailedMessages() {
  const msgs = await prisma.outboundMessage.findMany({
    where: { status: 'ERROR', attempts: { lt: 5 }, createdAt: { gt: new Date(Date.now() - 48 * 3600_000) } },
    take: 50,
  });
  for (const m of msgs) await dispatchMessage(m.id);
  return msgs.length;
}

export async function automaticBackup() {
  const company = await getCompany();
  if (!company.backupAutoEnabled) return false;
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', hour12: false }).format(now));
  if (hour !== company.backupHour) return false;
  const today = new Date(now.getTime() - 20 * 3600_000);
  const done = await prisma.backup.count({ where: { automatic: true, createdAt: { gt: today } } });
  if (done) return false;
  await createBackup(null, true);
  await reconcileBackups();
  await pruneAutomaticBackups(company.backupRetention);
  return true;
}

let running = false;

/** Ejecuta una ronda de tareas. Devuelve false si otra instancia (o la ronda anterior) la tiene en curso. */
export async function runScheduledJobs(): Promise<boolean> {
  if (running) return false; // la ronda anterior (p. ej. una copia grande) aún no ha terminado
  running = true;
  const lock = new pg.Client({ connectionString: env.DATABASE_URL });
  try {
    await lock.connect();
    const { rows } = await lock.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [SCHEDULER_LOCK_ID]);
    if (!rows[0]?.locked) return false;
    const jobs = { expireQuotes, flagOverdueTickets, purgeAccessCodes, cleanupSessions, retryFailedMessages, automaticBackup };
    for (const [name, job] of Object.entries(jobs)) {
      try {
        const result = await job();
        if (result) logger.info({ job: name, result }, 'Tarea programada ejecutada');
      } catch (err) {
        logger.error({ err, job: name }, 'Error en tarea programada');
      }
    }
    await lock.query('SELECT pg_advisory_unlock($1)', [SCHEDULER_LOCK_ID]);
    return true;
  } catch (err) {
    logger.error({ err }, 'No se pudieron ejecutar las tareas programadas');
    return false;
  } finally {
    running = false;
    // Cerrar la conexión libera también el bloqueo si algo falló antes del desbloqueo.
    await lock.end().catch(() => undefined);
  }
}

export function startScheduler() {
  const first = setTimeout(() => void runScheduledJobs(), 15_000);
  const timer = setInterval(() => void runScheduledJobs(), INTERVAL_MS);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
