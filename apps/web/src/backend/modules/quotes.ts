import { collection, doc } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx, Profile } from '../core/context';
import { DAY, nowIso, quoteNumber, ref } from '../core/db';
import { badRequest, conflict } from '../core/errors';
import { csvEnum, matches, optDate, optStr, paged, paginationSchema, parse, reqStr, sortBy } from '../core/http';
import { QUOTE_STATUS_LABELS } from '../core/labels';
import { FileResult, Router } from '../core/router';
import { batched, transact } from '../core/tx';
import { QuoteStatusValues } from '../core/types';
import { getClient, nextCounter } from './clients';
import { exportRows } from './export';
import { audit, getCompany, logActivity, notifyUsers } from './shared';
import { changeStatus, inScope, notifyTicketClient } from './tickets';
import { actor as actorOf, applyTransition, docToTicket, loadTicket, saveTicket, staffAfterTransition, ticketIndex, type TicketDoc } from './tickets-core';
import {
  addEvent,
  assertEditable,
  lineSchema,
  loadQuote,
  prepareLines,
  quoteIndex,
  saveQuote,
  ticketQuoteRef,
  type DecisionInput,
  type LineInput,
  type QuoteDoc,
} from './quotes-core';

/** Propone líneas a partir del trabajo registrado en el ticket (materiales usados y horas dedicadas). */
export async function linesFromTicket(ctx: Ctx, t: TicketDoc): Promise<LineInput[]> {
  const company = await getCompany(ctx);
  const lines: LineInput[] = t.materials.map((m) => ({ type: 'REPUESTO', description: m.description, quantity: m.quantity, unitPrice: m.unitPrice, discountPct: 0, taxRate: company.defaultTaxRate }));
  const minutes = t.timeEntries.filter((e) => e.endedAt).reduce((s, e) => s + e.minutes, 0);
  const hours = Math.max(0.25, Math.ceil((minutes / 60) * 4) / 4); // fracciones de 15 min
  lines.unshift({
    type: 'MANO_OBRA',
    description: `Mano de obra técnica · ${t.device.brand} ${t.device.model}`,
    quantity: minutes ? hours : 1,
    unitPrice: company.hourlyRate,
    discountPct: 0,
    taxRate: company.defaultTaxRate,
  });
  return lines;
}

/** Copia el estado del presupuesto en la ficha del ticket (dentro de la misma escritura). */
export function syncTicketQuote(tk: TicketDoc, q: QuoteDoc) {
  tk.quotes = [...tk.quotes.filter((x) => x.id !== q.id), ticketQuoteRef(q)];
}

/**
 * Registra la aceptación o rechazo del cliente con trazabilidad (fecha, nombre, canal, navegador)
 * y actualiza el ticket asociado.
 */
export async function decideQuote(ctx: Ctx, quoteId: string, input: DecisionInput, opts: { inboxRef?: ReturnType<typeof ref> } = {}) {
  const company = await getCompany(ctx);
  const result = await transact(ctx, async (t) => {
    if (opts.inboxRef) {
      const item = await t.get(opts.inboxRef);
      if (!item.exists()) return null; // ya procesado en otra sesión
    }
    const q = await loadQuote(ctx, quoteId, t);
    const ts = q.ticketId ? await t.get(doc(ctx.db, 'tickets', q.ticketId)) : null;
    if (!['ENVIADO', 'PENDIENTE_APROBACION'].includes(q.status)) throw conflict('El presupuesto ya ha sido respondido o no está pendiente de aprobación');
    if (new Date(q.validUntil) < new Date(new Date().setHours(0, 0, 0, 0))) throw conflict('El presupuesto ha caducado');
    q.status = input.decision;
    q.decidedAt = nowIso();
    q.decisionChannel = input.channel;
    q.decisionName = input.name;
    q.decisionComment = input.comment ?? null;
    addEvent(q, input.decision, { channel: input.channel, actorName: input.name, comment: input.comment ?? null, userAgent: input.userAgent ?? null, user: input.actor.name ? { name: input.actor.name } : null });
    let tk: TicketDoc | null = null;
    let events: string[] = [];
    if (ts?.exists()) {
      tk = docToTicket(ts);
      logActivity(t, ctx, tk, 'PRESUPUESTO', `Presupuesto ${q.number} ${input.decision === 'APROBADO' ? 'aceptado' : 'rechazado'} por ${input.name}${input.comment ? `: ${input.comment}` : ''}`, {
        isPublic: true,
        user: input.actor.id && input.actor.name ? { id: input.actor.id, name: input.actor.name } : null,
      });
      if (input.decision === 'APROBADO' && ['PRESUPUESTO_ENVIADO', 'PENDIENTE_APROBACION', 'PENDIENTE_PRESUPUESTO'].includes(tk.status)) {
        events = applyTransition(t, ctx, tk, 'PRESUPUESTO_APROBADO', { id: input.actor.id, role: input.actor.role, name: input.actor.name }, {
          requireQualityControl: company.requireQualityControl,
          system: true,
          comment: `Presupuesto ${q.number} aceptado (${input.channel.toLowerCase()})`,
        });
      }
      syncTicketQuote(tk, q);
      saveTicket(t, ctx, tk);
    }
    saveQuote(t, ctx, q);
    if (opts.inboxRef) t.delete(opts.inboxRef);
    return { q, tk, events };
  });
  if (!result) return null;
  const { q, tk } = result;
  await batched(ctx, async (w) => {
    if (tk) await staffAfterTransition(w, ctx, tk, input.actor.id);
    if (input.decision === 'APROBADO') {
      if (tk) await notifyTicketClient(w, ctx, 'PRESUPUESTO_APROBADO', tk, undefined, q);
      else {
        const client = await getClient(ctx, q.clientId);
        const { notifyClient, portalUserIds } = await import('./shared');
        await notifyClient(w, ctx, 'PRESUPUESTO_APROBADO', { client, quote: q, portalUserIds: await portalUserIds(ctx, q.clientId) });
      }
    }
    notifyUsers(
      w,
      ctx,
      [q.createdById, tk?.assignedTechId].filter((x) => x !== input.actor.id),
      `Presupuesto ${input.decision === 'APROBADO' ? 'aceptado' : 'rechazado'}`,
      `${q.number}${tk ? ` · ${tk.number}` : ''} · ${input.name}`,
      tk ? `/tickets/${tk.id}` : `/presupuestos/${q.id}`,
    );
  });
  return q;
}

/** Marca el presupuesto como visualizado por el cliente (primer acceso). */
export async function markQuoteViewed(ctx: Ctx, quoteId: string, meta: { channel: 'ENLACE_PUBLICO' | 'PORTAL'; userAgent?: string | null; inboxRef?: ReturnType<typeof ref>; at?: string }) {
  const company = await getCompany(ctx);
  const res = await transact(ctx, async (t) => {
    if (meta.inboxRef) {
      const item = await t.get(meta.inboxRef);
      if (!item.exists()) return null;
    }
    const q = await loadQuote(ctx, quoteId, t);
    const ts = q.ticketId ? await t.get(doc(ctx.db, 'tickets', q.ticketId)) : null;
    if (meta.inboxRef) t.delete(meta.inboxRef);
    if (q.status !== 'ENVIADO') return null;
    q.status = 'PENDIENTE_APROBACION';
    q.viewedAt = meta.at ?? nowIso();
    addEvent(q, 'VISUALIZADO', { channel: meta.channel, userAgent: meta.userAgent ?? null });
    let tk: TicketDoc | null = null;
    if (ts?.exists()) {
      tk = docToTicket(ts);
      if (tk.status === 'PRESUPUESTO_ENVIADO') {
        applyTransition(t, ctx, tk, 'PENDIENTE_APROBACION', { id: null, role: 'CLIENTE' }, { requireQualityControl: company.requireQualityControl, system: true, comment: 'El cliente ha consultado el presupuesto' });
      }
      syncTicketQuote(tk, q);
      saveTicket(t, ctx, tk);
    }
    saveQuote(t, ctx, q);
    return tk;
  });
  if (res) await batched(ctx, (w) => staffAfterTransition(w, ctx, res, null));
}

const listSchema = paginationSchema.extend({
  status: csvEnum(QuoteStatusValues),
  clientId: z.string().optional(),
  ticketId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  export: z.enum(['csv', 'xlsx']).optional(),
});

const quoteSchema = z.object({
  clientId: reqStr(40, 'Seleccione el cliente'),
  ticketId: optStr(40),
  validUntil: optDate,
  globalDiscountPct: z.coerce.number().min(0).max(100).default(0),
  notes: optStr(5000),
  conditions: optStr(10000),
  lines: z.array(lineSchema).max(200).default([]),
  fromTicket: z.boolean().default(false),
});

async function newQuoteDoc(t: Parameters<typeof nextCounter>[0], ctx: Ctx, user: Profile, base: Omit<QuoteDoc, 'id' | 'number' | 'indexKey' | 'createdAt' | 'updatedAt' | 'events' | 'createdById' | 'createdBy' | 'status' | 'issueDate' | 'sentAt' | 'viewedAt' | 'decidedAt' | 'decisionChannel' | 'decisionName' | 'decisionComment' | 'decisionIp'>) {
  const year = new Date().getFullYear();
  const seq = await nextCounter(t, ctx, `quote-${year}`);
  const now = nowIso();
  const q: QuoteDoc = {
    ...base,
    id: doc(collection(ctx.db, 'quotes')).id,
    number: quoteNumber(year, seq),
    indexKey: now.slice(0, 7),
    status: 'BORRADOR',
    issueDate: now,
    sentAt: null,
    viewedAt: null,
    decidedAt: null,
    decisionChannel: null,
    decisionName: null,
    decisionComment: null,
    decisionIp: null,
    createdById: user.id,
    createdBy: { id: user.id, name: user.name },
    createdAt: now,
    updatedAt: now,
    events: [],
  };
  return q;
}

export function registerQuotes(r: Router) {
  const view = { perms: ['quotes.view'] } as const;

  r.get('/quotes', { perms: [...view.perms] }, async ({ ctx, user, query }) => {
    const q = parse(listSchema, query);
    const from = q.from?.getTime();
    const to = q.to ? q.to.getTime() + 86_399_999 : undefined;
    let rows = (await quoteIndex(ctx).all()).filter((x) => {
      if (q.status?.length && !q.status.includes(x.status)) return false;
      if (q.clientId && x.clientId !== q.clientId) return false;
      if (q.ticketId && x.ticketId !== q.ticketId) return false;
      const d = new Date(x.issueDate).getTime();
      if (from !== undefined && d < from) return false;
      if (to !== undefined && d > to) return false;
      if (q.q && !matches(q.q, x.number, x.client.name, x.ticket?.number)) return false;
      return true;
    });
    if (user.role === 'TECNICO') {
      const tickets = new Map((await ticketIndex(ctx).all()).map((t) => [t.id, t]));
      rows = rows.filter((x) => x.createdById === user.id || (x.ticketId && tickets.has(x.ticketId) && inScope(user)(tickets.get(x.ticketId)!)));
    }
    rows = sortBy(rows, (x) => x.issueDate, 'desc');
    if (q.export) {
      return exportRows(q.export, 'presupuestos', [
        { header: 'Número', value: (x) => x.number },
        { header: 'Fecha', value: (x) => new Date(x.issueDate) },
        { header: 'Válido hasta', value: (x) => new Date(x.validUntil) },
        { header: 'Cliente', value: (x) => x.client.name, width: 30 },
        { header: 'Ticket', value: (x) => x.ticket?.number },
        { header: 'Estado', value: (x) => QUOTE_STATUS_LABELS[x.status] },
        { header: 'Base imponible', value: (x) => x.taxBase, money: true },
        { header: 'IVA', value: (x) => x.taxTotal, money: true },
        { header: 'Total', value: (x) => x.total, money: true },
        { header: 'Decisión', value: (x) => (x.decidedAt ? new Date(x.decidedAt) : null) },
      ], rows);
    }
    return paged(rows, q);
  });

  r.post('/quotes', { perms: ['quotes.create'] }, async ({ ctx, user, body }) => {
    const data = parse(quoteSchema, body);
    const company = await getCompany(ctx);
    const client = await getClient(ctx, data.clientId);
    let ticket: TicketDoc | null = null;
    if (data.ticketId) {
      ticket = await loadTicket(ctx, user, data.ticketId).catch(() => null);
      if (!ticket) throw badRequest('Ticket no válido');
      if (ticket.clientId !== data.clientId) throw badRequest('El ticket pertenece a otro cliente');
    }
    const lines = data.fromTicket && ticket && !data.lines.length ? await linesFromTicket(ctx, ticket) : data.lines;
    const { rows, header } = prepareLines(lines, data.globalDiscountPct);
    const validUntil = (data.validUntil ?? new Date(Date.now() + company.quoteValidityDays * DAY)).toISOString();
    const quote = await transact(ctx, async (t) => {
      const tk = ticket ? await loadTicket(ctx, user, ticket.id, t) : null;
      const q = await newQuoteDoc(t, ctx, user, {
        clientId: client.id,
        client: { id: client.id, name: client.name, code: client.code },
        ticketId: tk?.id ?? null,
        ticket: tk ? { id: tk.id, number: tk.number } : null,
        trackingId: tk?.trackingId ?? null,
        validUntil,
        notes: data.notes ?? null,
        conditions: data.conditions ?? null,
        ...header,
        lines: rows,
      });
      addEvent(q, 'CREADO', { user: { name: user.name } });
      saveQuote(t, ctx, q);
      if (tk) {
        logActivity(t, ctx, tk, 'PRESUPUESTO', `Presupuesto ${q.number} creado (borrador)`);
        syncTicketQuote(tk, q);
        saveTicket(t, ctx, tk);
      }
      return q;
    });
    if (ticket?.status === 'EN_DIAGNOSTICO') {
      await changeStatus(ctx, user, ticket.id, 'PENDIENTE_PRESUPUESTO', { system: true, comment: `Presupuesto ${quote.number} en preparación` });
    }
    await audit(ctx, { action: 'CREAR', entity: 'Quote', entityId: quote.id, summary: quote.number });
    return quote;
  });

  r.get('/quotes/:id', { perms: [...view.perms] }, async ({ ctx, params }) => {
    const q = await loadQuote(ctx, params.id!);
    const [client, t] = await Promise.all([getClient(ctx, q.clientId), q.ticketId ? ticketIndex(ctx).get(q.ticketId) : Promise.resolve(undefined)]);
    return {
      ...q,
      lines: sortBy(q.lines, (l) => l.position),
      client,
      ticket: t ? { id: t.id, number: t.number, status: t.status, device: { brand: t.device.brand, model: t.device.model, serialNumber: t.device.serialNumber, category: t.device.category } } : null,
    };
  });

  r.put('/quotes/:id', { perms: ['quotes.create'] }, async ({ ctx, user, params, body }) => {
    const data = parse(quoteSchema.omit({ clientId: true, ticketId: true, fromTicket: true }), body);
    const { rows, header } = prepareLines(data.lines, data.globalDiscountPct);
    const q = await transact(ctx, async (t) => {
      const q = await loadQuote(ctx, params.id!, t);
      const ts = q.ticketId ? await t.get(doc(ctx.db, 'tickets', q.ticketId)) : null;
      assertEditable(q);
      Object.assign(q, { validUntil: data.validUntil ? data.validUntil.toISOString() : q.validUntil, notes: data.notes ?? null, conditions: data.conditions ?? null, ...header, lines: rows });
      addEvent(q, 'MODIFICADO', { user: { name: user.name } });
      saveQuote(t, ctx, q);
      if (ts?.exists()) {
        const tk = docToTicket(ts);
        syncTicketQuote(tk, q);
        saveTicket(t, ctx, tk, { touch: false });
      }
      return q;
    });
    await audit(ctx, { action: 'MODIFICAR', entity: 'Quote', entityId: q.id, summary: `${q.number} · total ${header.total}` });
    return q;
  });

  r.post('/quotes/:id/send', { perms: ['quotes.send'] }, async ({ ctx, user, params, body }) => {
    const { sendEmail } = parse(z.object({ sendEmail: z.boolean().default(true) }), body);
    const q = await transact(ctx, async (t) => {
      const q = await loadQuote(ctx, params.id!, t);
      const ts = q.ticketId ? await t.get(doc(ctx.db, 'tickets', q.ticketId)) : null;
      if (q.status !== 'BORRADOR') throw conflict('El presupuesto ya fue enviado');
      if (!q.lines.length) throw badRequest('El presupuesto no tiene conceptos');
      if (new Date(q.validUntil) < new Date()) throw badRequest('La fecha de validez ya ha pasado. Modifíquela antes de enviar.');
      q.status = 'ENVIADO';
      q.sentAt = nowIso();
      q.issueDate = q.sentAt;
      addEvent(q, 'ENVIADO', { user: { name: user.name }, comment: sendEmail ? 'Notificado al cliente' : 'Entregado en mano / sin notificación' });
      saveQuote(t, ctx, q);
      if (ts?.exists()) {
        const tk = docToTicket(ts);
        logActivity(t, ctx, tk, 'PRESUPUESTO', `Presupuesto ${q.number} enviado al cliente`, { isPublic: true });
        syncTicketQuote(tk, q);
        saveTicket(t, ctx, tk);
      }
      return q;
    });
    if (q.ticketId) {
      const tk = await loadTicket(ctx, user, q.ticketId).catch(() => null);
      // También antes del diagnóstico: presupuesto directo en mostrador para una reparación conocida.
      if (tk && ['RECIBIDO', 'PENDIENTE_DIAGNOSTICO', 'EN_DIAGNOSTICO', 'PENDIENTE_PRESUPUESTO', 'PENDIENTE_APROBACION'].includes(tk.status)) {
        await changeStatus(ctx, user, tk.id, 'PRESUPUESTO_ENVIADO', { system: true, notify: false, comment: `Presupuesto ${q.number}` });
      }
    }
    if (sendEmail) {
      await batched(ctx, async (w) => {
        if (q.ticketId) {
          const tk = await loadTicket(ctx, user, q.ticketId);
          await notifyTicketClient(w, ctx, 'PRESUPUESTO_ENVIADO', tk, undefined, q);
        } else {
          const client = await getClient(ctx, q.clientId);
          const { notifyClient, portalUserIds } = await import('./shared');
          await notifyClient(w, ctx, 'PRESUPUESTO_ENVIADO', { client, quote: q, portalUserIds: await portalUserIds(ctx, q.clientId) });
        }
      });
    }
    await audit(ctx, { action: 'ENVIAR', entity: 'Quote', entityId: q.id, summary: q.number });
    return loadQuote(ctx, q.id);
  });

  r.post('/quotes/:id/decision', { perms: ['quotes.decide'] }, async ({ ctx, user, params, body }) => {
    const data = parse(
      z.object({
        decision: z.enum(['APROBADO', 'RECHAZADO']),
        channel: z.enum(['PRESENCIAL', 'TELEFONO', 'EMAIL']),
        name: reqStr(150, 'Indique el nombre de quien acepta o rechaza'),
        comment: optStr(2000),
      }),
      body,
    );
    const q = await decideQuote(ctx, params.id!, { ...data, userAgent: navigator.userAgent, actor: actorOf(user) });
    await audit(ctx, { action: data.decision === 'APROBADO' ? 'APROBAR' : 'RECHAZAR', entity: 'Quote', entityId: params.id, summary: `${q?.number ?? ''} · ${data.channel} · ${data.name}` });
    return q;
  });

  r.post('/quotes/:id/reopen', { perms: ['quotes.create'] }, async ({ ctx, user, params }) => {
    const q = await transact(ctx, async (t) => {
      const q = await loadQuote(ctx, params.id!, t);
      const ts = q.ticketId ? await t.get(doc(ctx.db, 'tickets', q.ticketId)) : null;
      if (q.status === 'BORRADOR' || q.status === 'APROBADO') throw conflict('Este presupuesto no puede reabrirse');
      Object.assign(q, { status: 'BORRADOR', decidedAt: null, decisionChannel: null, decisionName: null, decisionComment: null, decisionIp: null, viewedAt: null });
      addEvent(q, 'REABIERTO', { user: { name: user.name } });
      saveQuote(t, ctx, q);
      if (ts?.exists()) {
        const tk = docToTicket(ts);
        syncTicketQuote(tk, q);
        saveTicket(t, ctx, tk, { touch: false });
      }
      return q;
    });
    await audit(ctx, { action: 'REABRIR', entity: 'Quote', entityId: q.id, summary: q.number });
    return q;
  });

  r.post('/quotes/:id/duplicate', { perms: ['quotes.create'] }, async ({ ctx, user, params }) => {
    const company = await getCompany(ctx);
    const orig = await loadQuote(ctx, params.id!);
    const copy = await transact(ctx, async (t) => {
      const ts = orig.ticketId ? await t.get(doc(ctx.db, 'tickets', orig.ticketId)) : null;
      const c = await newQuoteDoc(t, ctx, user, {
        clientId: orig.clientId,
        client: orig.client,
        ticketId: orig.ticketId,
        ticket: orig.ticket,
        trackingId: orig.trackingId,
        validUntil: new Date(Date.now() + company.quoteValidityDays * DAY).toISOString(),
        globalDiscountPct: orig.globalDiscountPct,
        subtotal: orig.subtotal,
        discountTotal: orig.discountTotal,
        taxBase: orig.taxBase,
        taxTotal: orig.taxTotal,
        total: orig.total,
        notes: orig.notes,
        conditions: orig.conditions,
        lines: orig.lines.map((l) => ({ ...l, id: crypto.randomUUID() })),
      });
      addEvent(c, 'CREADO', { user: { name: user.name }, comment: `Copia de ${orig.number}` });
      saveQuote(t, ctx, c);
      if (ts?.exists()) {
        const tk = docToTicket(ts);
        syncTicketQuote(tk, c);
        saveTicket(t, ctx, tk, { touch: false });
      }
      return c;
    });
    await audit(ctx, { action: 'DUPLICAR', entity: 'Quote', entityId: copy.id, summary: `${orig.number} → ${copy.number}` });
    return copy;
  });

  r.delete('/quotes/:id', { perms: ['quotes.create'] }, async ({ ctx, params }) => {
    const q = await transact(ctx, async (t) => {
      const q = await loadQuote(ctx, params.id!, t);
      const ts = q.ticketId ? await t.get(doc(ctx.db, 'tickets', q.ticketId)) : null;
      if (q.status !== 'BORRADOR' || q.sentAt) throw conflict('Solo pueden eliminarse borradores que nunca se han enviado');
      t.delete(ref(ctx, 'quotes', q.id));
      quoteIndex(ctx).put(t, q.indexKey, q.id, null);
      if (ts?.exists()) {
        const tk = docToTicket(ts);
        tk.quotes = tk.quotes.filter((x) => x.id !== q.id);
        saveTicket(t, ctx, tk, { touch: false });
      }
      return q;
    });
    await audit(ctx, { action: 'ELIMINAR', entity: 'Quote', entityId: q.id, summary: q.number });
  });

  r.get('/quotes/:id/pdf', { perms: [...view.perms] }, async ({ ctx, params }) => {
    const q = await loadQuote(ctx, params.id!);
    const { renderQuotePdf } = await import('./pdf/quote');
    const tk = q.ticketId ? await ticketIndex(ctx).get(q.ticketId) : undefined;
    const device = tk ? { category: tk.device.category.name, brand: tk.device.brand, model: tk.device.model, serialNumber: tk.device.serialNumber } : null;
    const { blob, filename } = await renderQuotePdf(ctx, { ...q, device, problemDescription: tk?.problemDescription ?? null }, await getClient(ctx, q.clientId));
    return new FileResult(blob, filename);
  });
}
