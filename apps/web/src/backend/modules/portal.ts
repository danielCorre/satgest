/**
 * Portal de clientes: cada usuario con rol CLIENTE ve solo las reparaciones, presupuestos y
 * equipos de su propia ficha, a través de proyecciones sin datos internos (tracking,
 * portalQuotes, portalDevices, portalClients) que el personal mantiene al guardar.
 *
 * No hay consulta pública: el documento `tracking/{número}_{código}` solo lo leen el personal y
 * el cliente al que pertenece (firestore.rules). Lo que envía el cliente (mensajes, respuestas a
 * presupuestos, primera consulta) queda en `inbox` y lo registra una sesión del personal.
 */
import { collection, doc, getDoc, getDocs, limit, orderBy, query, where, writeBatch, type DocumentData } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx } from '../core/context';
import { nowIso, plain } from '../core/db';
import { badRequest, conflict, notFound } from '../core/errors';
import { optStr, parse, reqStr, sortBy } from '../core/http';
import { TICKET_STATUS_LABELS } from '../core/labels';
import { FileResult, Router } from '../core/router';
import type { TicketStatus } from '../core/types';
import { CLOSED_STATUSES } from './tickets-core';

type PublicQuote = DocumentData & { id: string; number: string; status: string; issueDate: string; validUntil: string; total: number };
type PortalQuote = PublicQuote & { clientId: string; trackingId: string | null; pending: boolean };

/** Respuesta a un presupuesto enviada y aún no registrada por el servicio técnico. */
async function pendingDecision(ctx: Ctx, quoteId: string) {
  const s = await getDoc(doc(ctx.db, 'inbox', `decision_${quoteId}`)).catch(() => null);
  return s?.exists() ? { decision: s.data().decision as string, name: s.data().name as string, at: s.data().createdAt as string } : null;
}

/** Vista de una reparación del cliente (solo si es suya). */
async function ownTracking(ctx: Ctx, clientId: string, trackingId: string) {
  const s = await getDoc(doc(ctx.db, 'tracking', trackingId)).catch(() => null);
  if (!s?.exists() || s.data().clientId !== clientId || !s.data().ticketId || s.data().anonymized) throw notFound('Reparación');
  return plain(s.data());
}

async function ticketView(ctx: Ctx, clientId: string, trackingId: string) {
  const t = await ownTracking(ctx, clientId, trackingId);
  const msgs = await getDocs(query(collection(ctx.db, 'tracking', trackingId, 'messages'), orderBy('createdAt', 'asc'), limit(500)));
  const quotes = sortBy(Object.values((t.quotes ?? {}) as Record<string, PublicQuote>), (q) => q.issueDate, 'desc');
  const pending = (t.pendingQuotes ?? {}) as Record<string, unknown>;
  return {
    id: trackingId,
    ticketId: t.ticketId as string,
    number: t.number,
    status: t.status,
    statusLabel: TICKET_STATUS_LABELS[t.status as TicketStatus],
    receivedAt: t.receivedAt,
    estimatedDate: t.estimatedDate,
    deliveredAt: t.deliveredAt,
    problemDescription: t.problemDescription,
    publicNotes: t.publicNotes,
    accessoriesReceived: t.accessoriesReceived,
    outcome: t.outcome,
    isWarranty: t.isWarranty,
    device: t.device,
    report: t.report,
    history: t.history ?? [],
    activities: sortBy((t.activities ?? []) as { at: string }[], (a) => a.at, 'desc'),
    attachments: t.attachments ?? [],
    quotes: await Promise.all(quotes.map(async (q) => ({ ...q, pendingDecision: pending[q.id] ? await pendingDecision(ctx, q.id) : null }))),
    messages: msgs.docs.map((m) => {
      const d = m.data();
      return { id: m.id, fromClient: !!d.fromClient, body: d.body, at: d.createdAt, author: d.fromClient ? null : (d.author?.name ?? 'Servicio técnico') };
    }),
    warranty: t.warranty ?? null,
  };
}

const decisionSchema = z.object({
  decision: z.enum(['APROBADO', 'RECHAZADO']),
  name: reqStr(150, 'Indique su nombre'),
  comment: optStr(2000),
  accept: z.boolean(),
});

export function registerPortal(r: Router) {
  const myClient = async (ctx: Ctx, clientId: string) => {
    const s = await getDoc(doc(ctx.db, 'portalClients', clientId));
    if (!s.exists()) throw notFound('Cliente');
    return plain({ ...s.data(), id: s.id });
  };
  const myTracking = async (ctx: Ctx, clientId: string) =>
    (await getDocs(query(collection(ctx.db, 'tracking'), where('clientId', '==', clientId)))).docs
      .map((d) => plain({ ...d.data(), trackingId: d.id }) as DocumentData & { trackingId: string })
      .filter((t) => t.ticketId && !t.anonymized);
  const myQuotes = async (ctx: Ctx, clientId: string) =>
    (await getDocs(query(collection(ctx.db, 'portalQuotes'), where('clientId', '==', clientId)))).docs.map((d) => plain({ ...d.data(), id: d.id }) as PortalQuote);
  const ownQuote = async (ctx: Ctx, clientId: string, id: string) => {
    const s = await getDoc(doc(ctx.db, 'portalQuotes', id)).catch(() => null);
    if (!s?.exists() || s.data().clientId !== clientId) throw notFound('Presupuesto');
    return plain({ ...s.data(), id: s.id }) as PortalQuote;
  };

  /** Primera consulta del presupuesto: el personal lo registra como «pendiente de aprobación». */
  const sendView = async (ctx: Ctx, q: PortalQuote, uid: string) => {
    if (q.status !== 'ENVIADO') return;
    await writeBatch(ctx.db)
      .set(doc(ctx.db, 'inbox', `view_${q.id}`), { type: 'VIEW', quoteId: q.id, trackingId: q.trackingId ?? null, clientId: q.clientId, uid, channel: 'PORTAL', userAgent: navigator.userAgent.slice(0, 300), createdAt: nowIso() })
      .commit()
      .catch(() => undefined); // ya registrada o no pendiente
  };

  r.get('/portal/summary', { access: 'client' }, async ({ ctx, user }) => {
    const id = user.clientId!;
    const [client, company, tickets, quotes, devices] = await Promise.all([
      myClient(ctx, id),
      getDoc(doc(ctx.db, 'public', 'company')).then((s) => (s.exists() ? plain(s.data()) : {})),
      myTracking(ctx, id),
      myQuotes(ctx, id),
      getDocs(query(collection(ctx.db, 'portalDevices'), where('clientId', '==', id))),
    ]);
    const closed = tickets.filter((t) => CLOSED_STATUSES.includes(t.status)).length;
    return {
      client,
      company: { name: company.name, phone: company.phone, email: company.email, address: company.address, privacyNotice: company.privacyNotice ?? '', quoteConditions: company.quoteConditions ?? '' },
      stats: { open: tickets.length - closed, closed, quotesPending: quotes.filter((q) => q.pending).length, devices: devices.size },
    };
  });

  r.get('/portal/tickets', { access: 'client' }, async ({ ctx, user }) => {
    const [tickets, quotes] = await Promise.all([myTracking(ctx, user.clientId!), myQuotes(ctx, user.clientId!)]);
    return sortBy(tickets, (t) => t.receivedAt, 'desc').map((t) => ({
      id: t.trackingId,
      ticketId: t.ticketId,
      number: t.number,
      status: t.status,
      statusLabel: TICKET_STATUS_LABELS[t.status as TicketStatus],
      receivedAt: t.receivedAt,
      estimatedDate: t.estimatedDate,
      deliveredAt: t.deliveredAt,
      problemDescription: t.problemDescription,
      device: { brand: t.device?.brand, model: t.device?.model, category: { name: t.device?.category } },
      pendingQuotes: quotes.filter((q) => q.pending && q.trackingId === t.trackingId).length,
    }));
  });

  /** :id es el identificador de la vista del ticket (lo devuelve el listado). */
  r.get('/portal/tickets/:id', { access: 'client' }, async ({ ctx, user, params }) => ticketView(ctx, user.clientId!, params.id!));

  /** Mensaje del cliente: queda en el hilo de la reparación y en la bandeja que procesa el personal. */
  r.post('/portal/tickets/:id/messages', { access: 'client' }, async ({ ctx, user, params, body }) => {
    const t = await ownTracking(ctx, user.clientId!, params.id!);
    const { body: text } = parse(z.object({ body: reqStr(3000, 'Escriba su mensaje') }), body);
    const m = doc(collection(ctx.db, 'tracking', params.id!, 'messages'));
    const at = nowIso();
    const b = writeBatch(ctx.db);
    b.set(m, { fromClient: true, body: text, author: null, uid: user.id, readAt: null, createdAt: at });
    b.set(doc(ctx.db, 'inbox', `msg_${m.id}`), { type: 'MESSAGE', trackingId: params.id, ticketId: t.ticketId, messageId: m.id, body: text, uid: user.id, createdAt: at });
    await b.commit();
    return { id: m.id, fromClient: true, body: text, at, author: null };
  });

  r.get('/portal/devices', { access: 'client' }, async ({ ctx, user }) => {
    const [devs, tickets] = await Promise.all([getDocs(query(collection(ctx.db, 'portalDevices'), where('clientId', '==', user.clientId!))), myTracking(ctx, user.clientId!)]);
    const now = Date.now();
    return sortBy(
      devs.docs.map((d) => {
        const own = sortBy(tickets.filter((t) => t.deviceId === d.id), (t) => t.receivedAt, 'desc');
        const w = own.map((t) => t.warranty).find((x) => x && x.status === 'ACTIVA' && new Date(x.endDate).getTime() >= now);
        return {
          id: d.id,
          ...(plain(d.data()) as { createdAt: string }),
          tickets: own.map((t) => ({ id: t.trackingId, number: t.number, status: t.status, statusLabel: TICKET_STATUS_LABELS[t.status as TicketStatus], receivedAt: t.receivedAt })),
          warrantyUntil: w?.endDate ?? null,
        };
      }),
      (d) => d.createdAt as string,
      'desc',
    );
  });

  r.get('/portal/quotes', { access: 'client' }, async ({ ctx, user }) =>
    sortBy(await myQuotes(ctx, user.clientId!), (q) => q.issueDate, 'desc').map((q) => ({
      id: q.id,
      number: q.number,
      status: q.status,
      issueDate: q.issueDate,
      validUntil: q.validUntil,
      total: q.total,
      pending: q.pending,
      ticket: q.ticket ? { ...q.ticket, trackingId: q.trackingId } : null,
    })),
  );

  r.get('/portal/quotes/:id', { access: 'client' }, async ({ ctx, user, params }) => {
    const q = await ownQuote(ctx, user.clientId!, params.id!);
    return { ...q, pendingDecision: await pendingDecision(ctx, q.id) };
  });

  r.post('/portal/quotes/:id/viewed', { access: 'client' }, async ({ ctx, user, params }) => {
    await sendView(ctx, await ownQuote(ctx, user.clientId!, params.id!), user.id);
  });

  r.get('/portal/quotes/:id/pdf', { access: 'client' }, async ({ ctx, user, params }) => {
    const q = await ownQuote(ctx, user.clientId!, params.id!);
    await sendView(ctx, q, user.id);
    const t = q.trackingId ? await ownTracking(ctx, user.clientId!, q.trackingId).catch(() => null) : null;
    const client = await myClient(ctx, user.clientId!);
    const { renderQuotePdf } = await import('./pdf/quote');
    const { blob, filename } = await renderQuotePdf(ctx, { ...q, device: t?.device ?? null, problemDescription: t?.problemDescription ?? null } as never, client as never);
    return new FileResult(blob, filename);
  });

  /** Aceptación o rechazo del presupuesto (una sola respuesta; la registra el personal). */
  r.post('/portal/quotes/:id/decision', { access: 'client' }, async ({ ctx, user, params, body }) => {
    const q = await ownQuote(ctx, user.clientId!, params.id!);
    const data = parse(decisionSchema, body);
    if (data.decision === 'APROBADO' && !data.accept) throw badRequest('Debe aceptar las condiciones del presupuesto');
    if (!q.pending) throw conflict('El presupuesto ya ha sido respondido o no está pendiente de aprobación');
    if (new Date(q.validUntil) < new Date(new Date().setHours(0, 0, 0, 0))) throw conflict('El presupuesto ha caducado');
    if (await pendingDecision(ctx, q.id)) throw conflict('Ya ha enviado su respuesta a este presupuesto. El servicio técnico la registrará en breve.');
    const at = nowIso();
    try {
      await writeBatch(ctx.db)
        .set(doc(ctx.db, 'inbox', `decision_${q.id}`), {
          type: 'DECISION',
          quoteId: q.id,
          trackingId: q.trackingId ?? null,
          clientId: q.clientId,
          uid: user.id,
          decision: data.decision,
          name: data.name,
          comment: data.comment ?? null,
          channel: 'PORTAL',
          userAgent: navigator.userAgent.slice(0, 300),
          createdAt: at,
        })
        .commit();
    } catch (e) {
      if ((e as { code?: string }).code === 'permission-denied') throw conflict('El presupuesto ya no admite respuesta (respondido, caducado o retirado).');
      throw e;
    }
    return { id: q.id, status: q.status, decision: data.decision, pending: true, decidedAt: at };
  });
}
