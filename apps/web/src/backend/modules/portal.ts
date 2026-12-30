import { collection, doc, getDoc, getDocs, limit, orderBy, query, where, writeBatch, type DocumentData } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx } from '../core/context';
import { nowIso, plain, ref } from '../core/db';
import { ApiError, badRequest, conflict, notFound } from '../core/errors';
import { optStr, parse, reqStr, sortBy } from '../core/http';
import { TICKET_STATUS_LABELS } from '../core/labels';
import { FileResult, Router } from '../core/router';
import type { TicketStatus } from '../core/types';
import { getCompany } from './shared';
import { CLOSED_STATUSES } from './tickets-core';

// ───────────────────────── Vista del cliente de un ticket ─────────────────────────

type PublicQuote = DocumentData & { id: string; number: string; status: string; issueDate: string; validUntil: string; total: number };

const notTracked = () => new ApiError(404, 'No existe ningún ticket con ese número y código. Revise los datos de su resguardo.', 'NOT_FOUND');

/** Documento de seguimiento de un ticket (id secreto: número + código del resguardo). */
async function getTracking(ctx: Ctx, trackingId: string) {
  const s = await getDoc(doc(ctx.db, 'tracking', trackingId));
  if (!s.exists() || !s.data().ticketId || s.data().anonymized) throw notTracked();
  return plain(s.data());
}

const credentials = z.object({
  number: z.string().trim().toUpperCase().min(5).max(30),
  code: z.string().trim().toUpperCase().min(4).max(20),
});
const trackingIdOf = (c: { number: string; code: string }) => `${c.number}_${c.code}`;

/** Respuesta a un presupuesto enviada y aún no registrada por el servicio técnico. */
async function pendingDecision(ctx: Ctx, quoteId: string) {
  const s = await getDoc(doc(ctx.db, 'inbox', `decision_${quoteId}`)).catch(() => null);
  return s?.exists() ? { decision: s.data().decision as string, name: s.data().name as string, at: s.data().createdAt as string } : null;
}

export async function trackingView(ctx: Ctx, trackingId: string) {
  const t = await getTracking(ctx, trackingId);
  const msgs = await getDocs(query(collection(ctx.db, 'tracking', trackingId, 'messages'), orderBy('createdAt', 'asc'), limit(500)));
  const quotes = sortBy(Object.values((t.quotes ?? {}) as Record<string, PublicQuote>), (q) => q.issueDate, 'desc');
  const pending = (t.pendingQuotes ?? {}) as Record<string, unknown>;
  return {
    id: t.ticketId as string,
    trackingId,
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
    quotes: await Promise.all(
      quotes.map(async (q) => ({ ...q, pendingDecision: pending[q.id] ? await pendingDecision(ctx, q.id) : null })),
    ),
    messages: msgs.docs.map((m) => {
      const d = m.data();
      return { id: m.id, fromClient: !!d.fromClient, body: d.body, at: d.createdAt, author: d.fromClient ? null : (d.author ?? 'Servicio técnico') };
    }),
    warranty: t.warranty ?? null,
  };
}

/** Mensaje del cliente: queda en el hilo del ticket y en la bandeja que procesa el personal. */
async function clientMessage(ctx: Ctx, trackingId: string, body: string, uid: string | null) {
  const t = await getTracking(ctx, trackingId);
  const m = doc(collection(ctx.db, 'tracking', trackingId, 'messages'));
  const at = nowIso();
  const b = writeBatch(ctx.db);
  b.set(m, { fromClient: true, body, author: null, uid, readAt: null, createdAt: at });
  b.set(doc(ctx.db, 'inbox', `msg_${m.id}`), { type: 'MESSAGE', trackingId, ticketId: t.ticketId, messageId: m.id, body, uid, createdAt: at });
  await b.commit();
  return { id: m.id, fromClient: true, body, at, author: null };
}

const decisionSchema = z.object({
  decision: z.enum(['APROBADO', 'RECHAZADO']),
  name: reqStr(150, 'Indique su nombre'),
  comment: optStr(2000),
  accept: z.boolean(),
});

/** Registra la respuesta del cliente a un presupuesto (la confirma una sesión del personal). */
async function sendDecision(ctx: Ctx, trackingId: string | null, quote: PublicQuote & { clientId?: string }, data: z.infer<typeof decisionSchema>, channel: 'ENLACE_PUBLICO' | 'PORTAL', uid: string | null) {
  if (data.decision === 'APROBADO' && !data.accept) throw badRequest('Debe aceptar las condiciones del presupuesto');
  if (!['ENVIADO', 'PENDIENTE_APROBACION'].includes(quote.status)) throw conflict('El presupuesto ya ha sido respondido o no está pendiente de aprobación');
  if (new Date(quote.validUntil) < new Date(new Date().setHours(0, 0, 0, 0))) throw conflict('El presupuesto ha caducado');
  if (await pendingDecision(ctx, quote.id)) throw conflict('Ya ha enviado su respuesta a este presupuesto. El servicio técnico la registrará en breve.');
  const at = nowIso();
  const b = writeBatch(ctx.db);
  b.set(doc(ctx.db, 'inbox', `decision_${quote.id}`), {
    type: 'DECISION',
    quoteId: quote.id,
    trackingId,
    clientId: quote.clientId ?? null,
    uid,
    decision: data.decision,
    name: data.name,
    comment: data.comment ?? null,
    channel,
    userAgent: navigator.userAgent.slice(0, 300),
    createdAt: at,
  });
  try {
    await b.commit();
  } catch (e) {
    const err = e as { code?: string };
    if (err.code === 'permission-denied') throw conflict('El presupuesto ya no admite respuesta (respondido, caducado o retirado).');
    throw e;
  }
  return { id: quote.id, status: quote.status, decision: data.decision, pending: true, decidedAt: at };
}

/** Primera consulta del presupuesto por el cliente (pasa a «pendiente de aprobación»). */
async function sendView(ctx: Ctx, trackingId: string | null, quote: PublicQuote & { clientId?: string }, channel: 'ENLACE_PUBLICO' | 'PORTAL', uid: string | null) {
  if (quote.status !== 'ENVIADO') return;
  await writeBatch(ctx.db)
    .set(doc(ctx.db, 'inbox', `view_${quote.id}`), { type: 'VIEW', quoteId: quote.id, trackingId, clientId: quote.clientId ?? null, uid, channel, userAgent: navigator.userAgent.slice(0, 300), createdAt: nowIso() })
    .commit()
    .catch(() => undefined); // ya registrada o no pendiente
}

async function quotePdf(ctx: Ctx, quote: PublicQuote, client: Record<string, unknown> | null, download: boolean) {
  const { renderQuotePdf } = await import('./pdf/quote');
  const { blob, filename } = await renderQuotePdf(ctx, quote as never, client as never);
  void download;
  return new FileResult(blob, filename);
}

// ───────────────────────── Rutas ─────────────────────────

export function registerPortal(r: Router) {
  /** Datos públicos de la empresa (cabecera, pie, aviso de privacidad). */
  r.get('/public/company', { access: 'public' }, async ({ ctx }) => {
    const s = await getDoc(doc(ctx.db, 'public', 'company'));
    if (!s.exists()) return { name: 'Servicio técnico', legalName: '', phone: null, email: null, website: null, address: '', hasLogo: false, logo: null, privacyNotice: '', installed: false };
    const { categories: _c, ...rest } = plain(s.data());
    return { ...rest, installed: true };
  });

  r.post('/public/track', { access: 'public' }, async ({ ctx, body }) => trackingView(ctx, trackingIdOf(parse(credentials, body))));

  r.post('/public/track/messages', { access: 'public' }, async ({ ctx, body }) => {
    const data = parse(credentials.extend({ body: reqStr(3000, 'Escriba su mensaje') }), body);
    return clientMessage(ctx, trackingIdOf(data), data.body, null);
  });

  const trackedQuote = async (ctx: Ctx, creds: { number: string; code: string }, qid: string) => {
    const tid = trackingIdOf(creds);
    const t = await getTracking(ctx, tid);
    const q = (t.quotes ?? {})[qid] as PublicQuote | undefined;
    if (!q) throw notFound('Presupuesto');
    return { tid, q };
  };

  r.post('/public/track/quotes/:id/decision', { access: 'public' }, async ({ ctx, params, body }) => {
    const data = parse(credentials.merge(decisionSchema), body);
    const { tid, q } = await trackedQuote(ctx, data, params.id!);
    return sendDecision(ctx, tid, q, data, 'ENLACE_PUBLICO', null);
  });

  r.post('/public/track/quotes/:id/viewed', { access: 'public' }, async ({ ctx, params, body }) => {
    const { tid, q } = await trackedQuote(ctx, parse(credentials, body), params.id!);
    await sendView(ctx, tid, q, 'ENLACE_PUBLICO', null);
  });

  r.get('/public/track/quotes/:id/pdf', { access: 'public' }, async ({ ctx, params, query: qs }) => {
    const { tid, q } = await trackedQuote(ctx, parse(credentials, qs), params.id!);
    await sendView(ctx, tid, q, 'ENLACE_PUBLICO', null);
    const t = await getTracking(ctx, tid);
    return quotePdf(ctx, { ...q, device: t.device, problemDescription: t.problemDescription }, null, !!qs.download);
  });

  // ── Portal privado del cliente ──

  const myClient = async (ctx: Ctx, clientId: string) => {
    const s = await getDoc(doc(ctx.db, 'portalClients', clientId));
    if (!s.exists()) throw notFound('Cliente');
    return plain({ ...s.data(), id: s.id });
  };
  const myTracking = async (ctx: Ctx, clientId: string) =>
    (await getDocs(query(collection(ctx.db, 'tracking'), where('clientId', '==', clientId)))).docs
      .map((d) => plain({ ...d.data(), trackingId: d.id }) as DocumentData & { trackingId: string })
      .filter((t) => t.ticketId);
  const myQuotes = async (ctx: Ctx, clientId: string) =>
    (await getDocs(query(collection(ctx.db, 'portalQuotes'), where('clientId', '==', clientId)))).docs.map((d) => plain({ ...d.data(), id: d.id }) as PublicQuote & { clientId: string; trackingId: string | null; pending: boolean });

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
      company: { name: company.name, phone: company.phone, email: company.email, address: company.address },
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

  /** :id es el identificador de seguimiento (lo devuelve el listado). */
  const ownTracking = async (ctx: Ctx, clientId: string, id: string) => {
    const t = await getTracking(ctx, id).catch(() => null);
    if (!t || t.clientId !== clientId) throw notFound('Ticket');
    return id;
  };

  r.get('/portal/tickets/:id', { access: 'client' }, async ({ ctx, user, params }) => trackingView(ctx, await ownTracking(ctx, user.clientId!, params.id!)));

  r.post('/portal/tickets/:id/messages', { access: 'client' }, async ({ ctx, user, params, body }) => {
    const tid = await ownTracking(ctx, user.clientId!, params.id!);
    const { body: text } = parse(z.object({ body: reqStr(3000, 'Escriba su mensaje') }), body);
    return clientMessage(ctx, tid, text, user.id);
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

  const ownQuote = async (ctx: Ctx, clientId: string, id: string) => {
    const s = await getDoc(doc(ctx.db, 'portalQuotes', id)).catch(() => null);
    if (!s?.exists() || s.data().clientId !== clientId) throw notFound('Presupuesto');
    return plain({ ...s.data(), id: s.id }) as PublicQuote & { clientId: string; trackingId: string | null };
  };

  r.get('/portal/quotes/:id', { access: 'client' }, async ({ ctx, user, params }) => {
    const q = await ownQuote(ctx, user.clientId!, params.id!);
    return { ...q, pendingDecision: await pendingDecision(ctx, q.id) };
  });

  r.get('/portal/quotes/:id/pdf', { access: 'client' }, async ({ ctx, user, params, query: qs }) => {
    const q = await ownQuote(ctx, user.clientId!, params.id!);
    await sendView(ctx, q.trackingId, q, 'PORTAL', user.id);
    const t = q.trackingId ? await getTracking(ctx, q.trackingId).catch(() => null) : null;
    return quotePdf(ctx, { ...q, device: t?.device ?? null, problemDescription: t?.problemDescription ?? null }, await myClient(ctx, user.clientId!), !!qs.download);
  });

  r.post('/portal/quotes/:id/viewed', { access: 'client' }, async ({ ctx, user, params }) => {
    const q = await ownQuote(ctx, user.clientId!, params.id!);
    await sendView(ctx, q.trackingId, q, 'PORTAL', user.id);
  });

  r.post('/portal/quotes/:id/decision', { access: 'client' }, async ({ ctx, user, params, body }) => {
    const q = await ownQuote(ctx, user.clientId!, params.id!);
    return sendDecision(ctx, q.trackingId, q, parse(decisionSchema, body), 'PORTAL', user.id);
  });

  /** El cliente solo puede cambiar su canal preferido y el consentimiento comercial. */
  r.patch('/portal/preferences', { access: 'client' }, async ({ ctx, user, body }) => {
    const data = parse(z.object({ preferredChannel: z.enum(['EMAIL', 'WHATSAPP', 'AMBOS', 'NINGUNO']).optional(), marketingConsent: z.boolean().optional() }), body);
    const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
    if (!Object.keys(clean).length) return;
    const at = nowIso();
    const b = writeBatch(ctx.db);
    b.update(ref(ctx, 'portalClients', user.clientId!), { ...clean, updatedAt: at });
    // El personal copia el cambio a la ficha completa del cliente al procesar la bandeja.
    b.set(doc(collection(ctx.db, 'inbox')), { type: 'PREFERENCES', clientId: user.clientId, uid: user.id, changes: clean, createdAt: at });
    await b.commit();
  });

  r.get('/public/logo', { access: 'public' }, async ({ ctx }) => {
    const s = await getDoc(doc(ctx.db, 'public', 'company'));
    const logo = s.exists() ? (s.data().logo as string | null) : null;
    if (!logo) throw notFound('Logotipo');
    const { dataUrlToBlob } = await import('./files');
    return new FileResult(dataUrlToBlob(logo), 'logo.png');
  });

  void getCompany;
}
