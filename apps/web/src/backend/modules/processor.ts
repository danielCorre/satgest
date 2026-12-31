import { doc } from 'firebase/firestore';
import type { Ctx } from '../core/context';
import { DAY, nowIso, ref } from '../core/db';
import { batched, transact } from '../core/tx';
import { addEvent, loadQuote, quoteIndex, saveQuote } from './quotes-core';
import { syncTicketQuote } from './quotes';
import { getCompany, logActivity, notifyRoles, notifyUsers } from './shared';
import { CLOSED_STATUSES, docToTicket, saveTicket, ticketIndex, WORKSHOP_STATUSES } from './tickets-core';

/** Roles cuyas sesiones ejecutan las tareas automáticas. */
export const PROCESSOR_ROLES = ['ADMIN', 'RECEPCION', 'RESPONSABLE_TECNICO'];

/**
 * En el plan gratuito de Firebase no hay funciones en el servidor: las tareas automáticas
 * (caducidad de presupuestos, avisos de retraso, borrado de códigos de acceso) las ejecuta
 * cualquier sesión abierta de administración, recepción o responsable técnico, como mucho
 * cada 3 horas entre todas ellas.
 */
export function startProcessor(ctx: Ctx, onError: (msg: string) => void) {
  const timer = setTimeout(
    () =>
      void runMaintenance(ctx).catch((e) => {
        console.error('Mantenimiento:', e);
        onError(e instanceof Error ? e.message : String(e));
      }),
    8_000,
  );
  return {
    stop() {
      clearTimeout(timer);
    },
  };
}

// ───────────────────────── Tareas automáticas ─────────────────────────

/** Presupuestos enviados cuya validez ha vencido → Caducado. */
export async function expireQuotes(ctx: Ctx) {
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const expired = (await quoteIndex(ctx).all()).filter((q) => ['ENVIADO', 'PENDIENTE_APROBACION'].includes(q.status) && new Date(q.validUntil) < today);
  for (const s of expired) {
    const q = await transact(ctx, async (t) => {
      const q = await loadQuote(ctx, s.id, t);
      if (!['ENVIADO', 'PENDIENTE_APROBACION'].includes(q.status)) return null;
      const ts = q.ticketId ? await t.get(doc(ctx.db, 'tickets', q.ticketId)) : null;
      q.status = 'CADUCADO';
      addEvent(q, 'CADUCADO', { comment: 'Caducado automáticamente' });
      saveQuote(t, ctx, q);
      if (ts?.exists()) {
        const tk = docToTicket(ts);
        syncTicketQuote(tk, q);
        saveTicket(t, ctx, tk, { touch: false });
      }
      return q;
    });
    if (q) await batched(ctx, (w) => notifyUsers(w, ctx, [q.createdById], 'Presupuesto caducado', q.number, `/presupuestos/${q.id}`));
  }
  return expired.length;
}

/** Avisa al personal de las reparaciones que han superado la fecha estimada. */
export async function flagOverdueTickets(ctx: Ctx) {
  const now = Date.now();
  const overdue = (await ticketIndex(ctx).all()).filter(
    (t) => WORKSHOP_STATUSES.includes(t.status) && t.estimatedDate && new Date(t.estimatedDate).getTime() < now && !t.overdueNotifiedAt,
  );
  const flagged: { id: string; number: string; assignedTechId: string | null }[] = [];
  for (const s of overdue) {
    const tk = await transact(ctx, async (t) => {
      const ts = await t.get(doc(ctx.db, 'tickets', s.id));
      if (!ts.exists()) return null;
      const tk = docToTicket(ts);
      if (tk.overdueNotifiedAt) return null;
      tk.overdueNotifiedAt = nowIso();
      saveTicket(t, ctx, tk, { touch: false });
      return tk;
    });
    if (tk) flagged.push(tk);
  }
  if (flagged.length) {
    await batched(ctx, async (w) => {
      for (const t of flagged) notifyUsers(w, ctx, [t.assignedTechId], 'Reparación fuera de plazo', `${t.number}: actualice la fecha estimada e informe al cliente`, `/tickets/${t.id}`);
      await notifyRoles(w, ctx, ['RESPONSABLE_TECNICO'], `${flagged.length} reparación(es) fuera de plazo`, flagged.map((t) => t.number).join(', ').slice(0, 300), '/tickets?overdue=true');
    });
  }
  return flagged.length;
}

/** RGPD: elimina los códigos de acceso de equipos ya entregados o cancelados tras el plazo configurado. */
export async function purgeAccessCodes(ctx: Ctx) {
  const company = await getCompany(ctx);
  const limitMs = Date.now() - company.accessCodeRetentionDays * DAY;
  const candidates = (await ticketIndex(ctx).all()).filter((t) => t.hasAccessCode && CLOSED_STATUSES.includes(t.status) && t.closedAt && new Date(t.closedAt).getTime() <= limitMs);
  let n = 0;
  for (const s of candidates) {
    const done = await transact(ctx, async (t) => {
      const ts = await t.get(doc(ctx.db, 'tickets', s.id));
      if (!ts.exists()) return false;
      const tk = docToTicket(ts);
      if (!tk.hasAccessCode) return false;
      tk.hasAccessCode = false;
      tk.accessCodeType = null;
      tk.accessCodeRemovedAt = nowIso();
      t.delete(ref(ctx, 'secrets', tk.id));
      logActivity(t, ctx, tk, 'SISTEMA', 'Código de acceso eliminado automáticamente (plazo de conservación cumplido)', { user: null });
      saveTicket(t, ctx, tk, { touch: false });
      return true;
    });
    if (done) n++;
  }
  return n;
}

/** Ejecuta las tareas como mucho cada 3 horas (entre todas las sesiones del personal). */
export async function runMaintenance(ctx: Ctx, force = false) {
  const lock = ref(ctx, 'meta', 'maintenance');
  const go = await transact(ctx, async (t) => {
    const s = await t.get(lock);
    const last = s.exists() ? new Date(s.data().lastRunAt as string).getTime() : 0;
    if (!force && Date.now() - last < 3 * 3600_000) return false;
    t.set(lock, { lastRunAt: nowIso(), by: ctx.user?.id ?? null });
    return true;
  });
  if (!go) return null;
  const result: Record<string, number | string> = {};
  for (const [name, job] of Object.entries({ expireQuotes, flagOverdueTickets, purgeAccessCodes })) {
    try {
      result[name] = await job(ctx);
    } catch (e) {
      console.error(`Tarea ${name}:`, e);
      result[name] = e instanceof Error ? e.message : 'error';
    }
  }
  await batched(ctx, (w) => w.set(lock, { lastRunAt: nowIso(), by: ctx.user?.id ?? null, result }));
  return result;
}
