import { deleteField, doc, getDoc } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx } from '../core/context';
import { nowIso, plain, ref } from '../core/db';
import { conflict, notFound } from '../core/errors';
import { reqStr } from '../core/http';
import { LiveIndex } from '../core/live';
import { calculateTotals } from '../core/money';
import type { Tx, Writer } from '../core/tx';
import type { DecisionChannel, LineType, QuoteEventType, QuoteStatus, Role } from '../core/types';

export const lineSchema = z.object({
  type: z.enum(['MANO_OBRA', 'REPUESTO', 'MATERIAL', 'DESPLAZAMIENTO', 'SERVICIO', 'OTRO']),
  description: reqStr(500, 'Descripción obligatoria'),
  quantity: z.coerce.number().min(-100000).max(100000).refine((v) => v !== 0, 'La cantidad no puede ser 0'),
  unitPrice: z.coerce.number().min(0, 'El precio no puede ser negativo').max(1_000_000),
  discountPct: z.coerce.number().min(0).max(100).default(0),
  taxRate: z.coerce.number().min(0).max(100),
});
export type LineInput = z.infer<typeof lineSchema>;

export interface QuoteLine {
  id: string;
  position: number;
  type: LineType;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;
  taxRate: number;
  lineBase: number;
}
export interface QuoteEvent {
  id: string;
  type: QuoteEventType;
  channel: DecisionChannel | null;
  actorName: string | null;
  comment: string | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  user: { name: string } | null;
}

export interface QuoteDoc {
  id: string;
  number: string;
  indexKey: string;
  status: QuoteStatus;
  clientId: string;
  client: { id: string; name: string; code: string };
  ticketId: string | null;
  ticket: { id: string; number: string } | null;
  trackingId: string | null;
  issueDate: string;
  validUntil: string;
  globalDiscountPct: number;
  subtotal: number;
  discountTotal: number;
  taxBase: number;
  taxTotal: number;
  total: number;
  notes: string | null;
  conditions: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  decidedAt: string | null;
  decisionChannel: DecisionChannel | null;
  decisionName: string | null;
  decisionComment: string | null;
  decisionIp: string | null;
  createdById: string;
  createdBy: { id: string; name: string };
  createdAt: string;
  updatedAt: string;
  lines: QuoteLine[];
  events: QuoteEvent[];
}

export type QuoteSummary = Pick<
  QuoteDoc,
  'id' | 'number' | 'status' | 'clientId' | 'client' | 'ticketId' | 'ticket' | 'issueDate' | 'validUntil' | 'total' | 'taxBase' | 'taxTotal' | 'decidedAt' | 'createdById' | 'createdAt'
> & { createdBy: { name: string } };

export const quoteIndex = (ctx: Ctx) => {
  if (!ctx.live.quoteIndex) ctx.live.quoteIndex = new LiveIndex<QuoteSummary>(ctx, 'quoteIndex') as never;
  return ctx.live.quoteIndex as unknown as LiveIndex<QuoteSummary>;
};

const PENDING: QuoteStatus[] = ['ENVIADO', 'PENDIENTE_APROBACION'];

/** Lo que ve el cliente de un presupuesto (consulta pública y portal). */
export const publicQuote = (q: QuoteDoc) => ({
  id: q.id,
  number: q.number,
  status: q.status,
  issueDate: q.issueDate,
  validUntil: q.validUntil,
  subtotal: q.subtotal,
  discountTotal: q.discountTotal,
  globalDiscountPct: q.globalDiscountPct,
  taxBase: q.taxBase,
  taxTotal: q.taxTotal,
  total: q.total,
  notes: q.notes,
  conditions: q.conditions,
  decidedAt: q.decidedAt,
  decisionName: q.decisionName,
  ticket: q.ticket,
  lines: q.lines.map(({ id, type, description, quantity, unitPrice, discountPct, taxRate, lineBase }) => ({ id, type, description, quantity, unitPrice, discountPct, taxRate, lineBase })),
});

/** Guarda el presupuesto, su resumen y sus proyecciones públicas (seguimiento y portal). */
export function saveQuote(w: Writer, ctx: Ctx, q: QuoteDoc) {
  q.updatedAt = nowIso();
  const { id: _id, ...data } = q;
  w.set(ref(ctx, 'quotes', q.id), data);
  quoteIndex(ctx).put(w, q.indexKey, q.id, {
    id: q.id,
    number: q.number,
    status: q.status,
    clientId: q.clientId,
    client: q.client,
    ticketId: q.ticketId,
    ticket: q.ticket,
    issueDate: q.issueDate,
    validUntil: q.validUntil,
    total: q.total,
    taxBase: q.taxBase,
    taxTotal: q.taxTotal,
    decidedAt: q.decidedAt,
    createdById: q.createdById,
    createdAt: q.createdAt,
    createdBy: { name: q.createdBy.name },
  });
  const visible = q.status !== 'BORRADOR';
  const pending = PENDING.includes(q.status);
  // Fin de validez: último segundo del día indicado.
  const validEnd = new Date(new Date(q.validUntil).setHours(23, 59, 59, 999));
  if (visible) w.set(ref(ctx, 'portalQuotes', q.id), { ...publicQuote(q), clientId: q.clientId, trackingId: q.trackingId, pending, validEnd });
  else w.delete(ref(ctx, 'portalQuotes', q.id));
  if (q.trackingId) {
    w.set(
      ref(ctx, 'tracking', q.trackingId),
      {
        quotes: { [q.id]: visible ? publicQuote(q) : deleteField() },
        pendingQuotes: { [q.id]: pending ? validEnd : deleteField() },
      },
      { merge: true },
    );
  }
}

export async function loadQuote(ctx: Ctx, id: string, tx?: Tx): Promise<QuoteDoc> {
  const r = doc(ctx.db, 'quotes', id);
  const s = tx ? await tx.get(r) : await getDoc(r);
  if (!s.exists()) throw notFound('Presupuesto');
  return plain({ ...(s.data() as QuoteDoc), id: s.id });
}

export function prepareLines(lines: LineInput[], globalDiscountPct: number) {
  const totals = calculateTotals(lines, globalDiscountPct);
  return {
    rows: lines.map((l, i): QuoteLine => ({
      id: crypto.randomUUID(),
      position: i + 1,
      type: l.type,
      description: l.description,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      discountPct: l.discountPct,
      taxRate: l.taxRate,
      lineBase: totals.lines[i]!.lineBase,
    })),
    header: {
      globalDiscountPct,
      subtotal: totals.subtotal,
      discountTotal: totals.discountTotal,
      taxBase: totals.taxBase,
      taxTotal: totals.taxTotal,
      total: totals.total,
    },
  };
}

export function addEvent(q: QuoteDoc, type: QuoteEventType, e: Partial<Omit<QuoteEvent, 'id' | 'type' | 'createdAt'>> = {}) {
  q.events = [
    ...q.events,
    { id: crypto.randomUUID(), type, channel: e.channel ?? null, actorName: e.actorName ?? null, comment: e.comment ?? null, ip: e.ip ?? null, userAgent: e.userAgent ?? null, user: e.user ?? null, createdAt: nowIso() },
  ];
}

export function assertEditable(q: QuoteDoc) {
  if (q.status !== 'BORRADOR') throw conflict('Solo pueden modificarse presupuestos en borrador. Reabra el presupuesto para editarlo.');
}

/** Resumen del presupuesto guardado en el ticket. */
export const ticketQuoteRef = (q: QuoteDoc) => ({ id: q.id, number: q.number, status: q.status, total: q.total, issueDate: q.issueDate, validUntil: q.validUntil });

export interface DecisionInput {
  decision: 'APROBADO' | 'RECHAZADO';
  channel: DecisionChannel;
  name: string;
  comment?: string | null;
  userAgent?: string | null;
  /** Usuario que registra la decisión (personal o usuario del portal). */
  actor: { id: string | null; role: Role; name?: string };
}
