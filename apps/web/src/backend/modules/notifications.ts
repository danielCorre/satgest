import { collection, doc, getCountFromServer, getDoc, getDocs, limit, orderBy, query as fsQuery, where, writeBatch } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx } from '../core/context';
import { nowIso, plain } from '../core/db';
import { conflict, notFound } from '../core/errors';
import { matches, paged, paginationSchema, parse } from '../core/http';
import { LiveQuery } from '../core/live';
import { Router } from '../core/router';
import { batched } from '../core/tx';
import { MessageChannelValues, type NotificationEvent } from '../core/types';
import { audit, EVENT_LABELS } from './shared';

interface NotificationRow {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

/** Avisos del usuario en vivo (los 50 más recientes). */
export const myNotifications = (ctx: Ctx) => {
  const key = `notifications:${ctx.user!.id}`;
  if (!ctx.live[key]) {
    ctx.live[key] = new LiveQuery<NotificationRow>(ctx, 'notifications', fsQuery(collection(ctx.db, 'users', ctx.user!.id, 'notifications'), orderBy('createdAt', 'desc'), limit(50)));
  }
  return ctx.live[key] as LiveQuery<NotificationRow>;
};

export const MESSAGE_STATUSES = ['PENDIENTE', 'ENVIADO', 'DESCARTADO', 'ERROR', 'NO_CONFIGURADO'] as const;

export interface OutboxRow {
  id: string;
  event: NotificationEvent;
  channel: 'EMAIL' | 'WHATSAPP';
  clientId: string;
  client: { id: string; name: string } | null;
  ticketId: string | null;
  ticket: { id: string; number: string } | null;
  quoteId: string | null;
  recipient: string | null;
  subject: string | null;
  body: string;
  status: (typeof MESSAGE_STATUSES)[number];
  error: string | null;
  attempts: number;
  sentAt: string | null;
  sentBy: { id: string; name: string } | null;
  createdAt: string;
}

/** Comunicaciones pendientes de enviar, en vivo (para el aviso del menú). */
export const pendingOutbox = (ctx: Ctx) => {
  if (!ctx.live.outboxPending) ctx.live.outboxPending = new LiveQuery<OutboxRow>(ctx, 'outbox', fsQuery(collection(ctx.db, 'outbox'), where('status', '==', 'PENDIENTE'), limit(300)));
  return ctx.live.outboxPending as LiveQuery<OutboxRow>;
};

export function registerNotifications(r: Router) {
  // ── Avisos internos (personal y clientes) ──
  r.get('/notifications', { access: 'auth' }, async ({ ctx, query }) => {
    const q = parse(z.object({ unread: z.enum(['true']).optional(), limit: z.coerce.number().int().min(1).max(50).default(30) }), query);
    const rows = await myNotifications(ctx).all();
    return { items: rows.filter((n) => !q.unread || !n.readAt).slice(0, q.limit), unread: rows.filter((n) => !n.readAt).length };
  });

  r.post('/notifications/:id/read', { access: 'auth' }, async ({ ctx, user, params }) => {
    await batched(ctx, (w) => w.update(doc(ctx.db, 'users', user.id, 'notifications', params.id!), { readAt: nowIso() }));
  });

  r.post('/notifications/read-all', { access: 'auth' }, async ({ ctx, user }) => {
    const unread = (await myNotifications(ctx).all()).filter((n) => !n.readAt);
    if (!unread.length) return;
    const b = writeBatch(ctx.db);
    unread.forEach((n) => b.update(doc(ctx.db, 'users', user.id, 'notifications', n.id), { readAt: nowIso() }));
    await b.commit();
  });

  // ── Comunicaciones con clientes (envío manual desde el correo o el WhatsApp del taller) ──
  r.get('/communications/messages', { perms: ['communications.view'] }, async ({ ctx, query }) => {
    const q = parse(
      paginationSchema.extend({
        status: z.enum(MESSAGE_STATUSES).optional(),
        channel: z.enum(MessageChannelValues).optional(),
        clientId: z.string().optional(),
        ticketId: z.string().optional(),
      }),
      query,
    );
    const col = collection(ctx.db, 'outbox');
    const base = q.status === 'PENDIENTE' ? await pendingOutbox(ctx).all() : (await getDocs(q.status ? fsQuery(col, where('status', '==', q.status), limit(1000)) : fsQuery(col, orderBy('createdAt', 'desc'), limit(1000)))).docs.map((d) => plain({ ...(d.data() as OutboxRow), id: d.id }));
    const rows = base
      .filter((m) => (!q.channel || m.channel === q.channel) && (!q.clientId || m.clientId === q.clientId) && (!q.ticketId || m.ticketId === q.ticketId))
      .filter((m) => !q.q || matches(q.q, m.recipient, m.subject, m.client?.name, m.ticket?.number))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const counts = await Promise.all(MESSAGE_STATUSES.map(async (s) => [s, (await getCountFromServer(fsQuery(col, where('status', '==', s)))).data().count] as const));
    const page = paged(rows, q);
    return { ...page, items: page.items.map((m) => ({ ...m, eventLabel: EVENT_LABELS[m.event] })), byStatus: Object.fromEntries(counts) };
  });

  r.get('/communications/pending-count', { perms: ['communications.view'] }, async ({ ctx }) => ({ pending: (await pendingOutbox(ctx).all()).length }));

  const setStatus = (path: string, to: 'ENVIADO' | 'DESCARTADO' | 'PENDIENTE', action: string) =>
    r.post(`/communications/messages/:id/${path}`, { perms: ['communications.view'] }, async ({ ctx, user, params }) => {
      const ref = doc(ctx.db, 'outbox', params.id!);
      const m = await getDoc(ref);
      if (!m.exists()) throw notFound('Comunicación');
      const status = m.data().status as string;
      if (to === 'PENDIENTE' && status === 'ENVIADO') throw conflict('El mensaje ya fue enviado');
      if (to !== 'PENDIENTE' && status !== 'PENDIENTE') throw conflict('La comunicación ya no está pendiente');
      const data = to === 'ENVIADO' ? { status: to, sentAt: nowIso(), sentBy: { id: user.id, name: user.name }, attempts: (Number(m.data().attempts) || 0) + 1 } : { status: to };
      await batched(ctx, (w) => w.update(ref, data));
      await audit(ctx, { action, entity: 'OutboundMessage', entityId: m.id, summary: m.data().recipient as string });
      return { ...plain({ ...(m.data() as OutboxRow), id: m.id }), ...data };
    });
  setStatus('sent', 'ENVIADO', 'MARCAR_ENVIADO');
  setStatus('discard', 'DESCARTADO', 'DESCARTAR_COMUNICACION');
  setStatus('resend', 'PENDIENTE', 'REACTIVAR_COMUNICACION');
}
