import { collection, doc, getDoc, getDocs, onSnapshot, query, where } from 'firebase/firestore';
import type { Ctx } from '../core/context';
import { DAY, nowIso, ref } from '../core/db';
import { ApiError } from '../core/errors';
import { batched, transact } from '../core/tx';
import { getClient, saveClient } from './clients';
import { processSubmission } from './intake';
import { addEvent, loadQuote, quoteIndex, saveQuote } from './quotes-core';
import { decideQuote, markQuoteViewed, syncTicketQuote } from './quotes';
import { audit, getCompany, logActivity, notifyRoles, notifyUsers } from './shared';
import { CLOSED_STATUSES, docToTicket, saveTicket, ticketIndex, WORKSHOP_STATUSES } from './tickets-core';

/** Roles que procesan la bandeja de entrada de clientes y las tareas automáticas. */
export const PROCESSOR_ROLES = ['ADMIN', 'RECEPCION', 'RESPONSABLE_TECNICO'];

type Item = { id: string; type: string; [k: string]: any };

async function processInboxItem(ctx: Ctx, item: Item) {
  const inboxRef = ref(ctx, 'inbox', item.id);
  switch (item.type) {
    case 'MESSAGE': {
      const done = await transact(ctx, async (t) => {
        const s = await t.get(inboxRef);
        if (!s.exists()) return null;
        const ts = await t.get(doc(ctx.db, 'tickets', item.ticketId));
        t.delete(inboxRef);
        if (!ts.exists()) return null;
        const tk = docToTicket(ts);
        tk.unreadClientMessages = (tk.unreadClientMessages ?? 0) + 1;
        logActivity(t, ctx, tk, 'MENSAJE', 'Nuevo mensaje del cliente', { user: null });
        saveTicket(t, ctx, tk);
        return tk;
      });
      if (done) {
        await batched(ctx, async (w) => {
          const title = `Mensaje del cliente · ${done.number}`;
          const body = String(item.body ?? '').slice(0, 140);
          const link = `/tickets/${done.id}`;
          if (done.assignedTechId) notifyUsers(w, ctx, [done.assignedTechId], title, body, link);
          await notifyRoles(w, ctx, ['RECEPCION'], title, body, link, done.assignedTechId);
        });
      }
      return;
    }
    case 'DECISION': {
      const s = await getDoc(doc(ctx.db, 'users', item.uid ?? '_')).catch(() => null);
      try {
        const q = await decideQuote(
          ctx,
          item.quoteId,
          {
            decision: item.decision,
            channel: item.channel,
            name: item.name,
            comment: item.comment,
            userAgent: item.userAgent,
            actor: { id: item.uid ?? null, role: 'CLIENTE', name: s?.exists() ? (s.data().name as string) : item.name },
          },
          { inboxRef },
        );
        if (q) {
          await audit(ctx, {
            action: item.decision === 'APROBADO' ? 'APROBAR' : 'RECHAZAR',
            entity: 'Quote',
            entityId: q.id,
            summary: `${q.number} · ${item.channel === 'PORTAL' ? 'portal' : 'enlace público'} · ${item.name}`,
          });
        }
      } catch (e) {
        // Presupuesto ya respondido, caducado o eliminado: la respuesta se descarta.
        if (e instanceof ApiError && [404, 409].includes(e.status)) await batched(ctx, (w) => w.delete(inboxRef));
        else throw e;
      }
      return;
    }
    case 'VIEW': {
      try {
        await markQuoteViewed(ctx, item.quoteId, { channel: item.channel, userAgent: item.userAgent, inboxRef, at: item.createdAt });
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) await batched(ctx, (w) => w.delete(inboxRef));
        else throw e;
      }
      return;
    }
    case 'PRIVACY':
    case 'PREFERENCES': {
      const client = await getClient(ctx, item.clientId).catch(() => null);
      await transact(ctx, async (t) => {
        const s = await t.get(inboxRef);
        if (!s.exists()) return;
        t.delete(inboxRef);
        if (!client) return;
        if (item.type === 'PRIVACY') {
          if (!client.privacyAcceptedAt) saveClient(t, ctx, { ...client, privacyAcceptedAt: item.at ?? nowIso() });
        } else {
          const ch = item.changes ?? {};
          const next = { ...client };
          if (['EMAIL', 'WHATSAPP', 'AMBOS', 'NINGUNO'].includes(ch.preferredChannel)) next.preferredChannel = ch.preferredChannel;
          if (typeof ch.marketingConsent === 'boolean') next.marketingConsent = ch.marketingConsent;
          saveClient(t, ctx, next);
        }
      });
      if (client && item.type === 'PREFERENCES') await audit(ctx, { action: 'PREFERENCIAS_CLIENTE', entity: 'Client', entityId: client.id, changes: item.changes, summary: 'Cambio desde el portal' });
      return;
    }
    default:
      await batched(ctx, (w) => w.delete(inboxRef));
  }
}

/**
 * Procesa en el navegador del personal lo que envían los clientes (mensajes, respuestas a
 * presupuestos, solicitudes del formulario web). En el plan gratuito de Firebase no hay
 * funciones en el servidor, así que lo hace cualquier sesión abierta de administración,
 * recepción o responsable técnico; las transacciones evitan que dos sesiones lo dupliquen.
 */
export function startProcessor(ctx: Ctx, onError: (msg: string) => void) {
  const failed = new Map<string, number>();
  const busy = new Set<string>();
  const run = async (key: string, fn: () => Promise<unknown>) => {
    if (busy.has(key)) return;
    const last = failed.get(key);
    if (last && Date.now() - last < 5 * 60_000) return;
    busy.add(key);
    try {
      await fn();
      failed.delete(key);
    } catch (e) {
      failed.set(key, Date.now());
      console.error('Procesando', key, e);
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      busy.delete(key);
    }
  };
  const queue: (() => Promise<void>)[] = [];
  let draining = false;
  const drain = async () => {
    if (draining) return;
    draining = true;
    while (queue.length) await queue.shift()!();
    draining = false;
    ctx.emitChange('inbox');
  };
  const unsubInbox = onSnapshot(
    collection(ctx.db, 'inbox'),
    (snap) => {
      for (const d of snap.docs) {
        const item = { ...d.data(), id: d.id } as Item;
        queue.push(() => run(`inbox/${d.id}`, () => processInboxItem(ctx, item)));
      }
      void drain();
    },
    (e) => console.error('Bandeja de entrada:', e),
  );
  const unsubSubs = onSnapshot(
    query(collection(ctx.db, 'submissions'), where('status', '==', 'PENDIENTE')),
    (snap) => {
      for (const d of snap.docs) queue.push(() => run(`submission/${d.id}`, () => processSubmission(ctx, d.id)));
      void drain();
    },
    (e) => console.error('Solicitudes web:', e),
  );
  const timer = setTimeout(() => void runMaintenance(ctx).catch((e) => console.error('Mantenimiento:', e)), 8_000);
  return {
    stop() {
      unsubInbox();
      unsubSubs();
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

/** Borra solicitudes ya procesadas con más de 90 días (solo guardaban la referencia al ticket). */
async function pruneSubmissions(ctx: Ctx) {
  const snap = await getDocs(query(collection(ctx.db, 'submissions'), where('status', '==', 'PROCESADA')));
  const old = snap.docs.filter((d) => new Date(d.data().processedAt ?? d.data().createdAt).getTime() < Date.now() - 90 * DAY);
  if (old.length) await batched(ctx, (w) => old.slice(0, 400).forEach((d) => w.delete(d.ref)));
  return old.length;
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
  for (const [name, job] of Object.entries({ expireQuotes, flagOverdueTickets, purgeAccessCodes, pruneSubmissions })) {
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
