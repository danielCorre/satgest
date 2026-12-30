import { z } from 'zod';
import { getCompany } from '../../lib/company.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { optStr, reqStr } from '../../lib/http.js';
import { calculateTotals } from '../../lib/money.js';
import { prisma, type Tx } from '../../lib/prisma.js';
import { notifyClient, notifyUsers } from '../notifications/service.js';
import { afterTransition, logActivity } from '../tickets/service.js';
import { applyTransition } from '../tickets/status-machine.js';
import type { DecisionChannel, LineType, Role } from '../../generated/prisma/enums.js';
import type { Quote } from '../../generated/prisma/client.js';

export const lineSchema = z.object({
  type: z.enum(['MANO_OBRA', 'REPUESTO', 'MATERIAL', 'DESPLAZAMIENTO', 'SERVICIO', 'OTRO']),
  productId: optStr(40),
  description: reqStr(500, 'Descripción obligatoria'),
  quantity: z.coerce.number().min(-100000).max(100000).refine((v) => v !== 0, 'La cantidad no puede ser 0'),
  unitPrice: z.coerce.number().min(0, 'El precio no puede ser negativo').max(1_000_000),
  discountPct: z.coerce.number().min(0).max(100).default(0),
  taxRate: z.coerce.number().min(0).max(100),
});

export type LineInput = z.infer<typeof lineSchema>;

/** Calcula totales y prepara las líneas para guardar (todo en servidor). */
export function prepareLines(lines: LineInput[], globalDiscountPct: number) {
  const totals = calculateTotals(lines, globalDiscountPct);
  return {
    totals,
    rows: lines.map((l, i) => ({
      position: i + 1,
      type: l.type as LineType,
      productId: l.productId ?? null,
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

/** Propone líneas a partir del trabajo registrado en el ticket (materiales y horas facturables). */
export async function linesFromTicket(ticketId: string): Promise<LineInput[]> {
  const company = await getCompany();
  const ticket = await prisma.ticket.findUniqueOrThrow({
    where: { id: ticketId },
    include: { materials: { include: { product: true } }, timeEntries: { where: { billable: true, endedAt: { not: null } } }, device: true },
  });
  const lines: LineInput[] = ticket.materials.map((m) => ({
    type: 'REPUESTO',
    productId: m.productId ?? null,
    description: m.description,
    quantity: m.quantity,
    unitPrice: m.unitPrice.toNumber(),
    discountPct: 0,
    taxRate: m.product?.taxRate.toNumber() ?? company.defaultTaxRate.toNumber(),
  }));
  const minutes = ticket.timeEntries.reduce((s, e) => s + e.minutes, 0);
  const hours = Math.max(0.25, Math.ceil((minutes / 60) * 4) / 4); // fracciones de 15 min
  lines.unshift({
    type: 'MANO_OBRA',
    productId: null,
    description: `Mano de obra técnica · ${ticket.device.brand} ${ticket.device.model}`,
    quantity: minutes ? hours : 1,
    unitPrice: company.hourlyRate.toNumber(),
    discountPct: 0,
    taxRate: company.defaultTaxRate.toNumber(),
  });
  return lines;
}

interface DecisionInput {
  decision: 'APROBADO' | 'RECHAZADO';
  channel: DecisionChannel;
  name: string;
  comment?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  /** Usuario que registra la decisión (personal o usuario del portal). */
  actor: { id: string | null; role: Role };
}

/**
 * Registra la aceptación o rechazo del cliente con trazabilidad completa
 * (fecha, nombre, canal, IP, agente de usuario) y actualiza el ticket asociado.
 */
export async function decideQuote(quote: Quote, input: DecisionInput) {
  if (!['ENVIADO', 'PENDIENTE_APROBACION'].includes(quote.status)) {
    throw conflict('El presupuesto no está pendiente de aprobación');
  }
  if (quote.validUntil < new Date(new Date().setHours(0, 0, 0, 0))) throw conflict('El presupuesto ha caducado');
  const company = await getCompany();
  const now = new Date();

  const result = await prisma.$transaction(async (tx: Tx) => {
    const updated = await tx.quote.updateMany({
      where: { id: quote.id, status: { in: ['ENVIADO', 'PENDIENTE_APROBACION'] } },
      data: {
        status: input.decision,
        decidedAt: now,
        decisionChannel: input.channel,
        decisionName: input.name,
        decisionComment: input.comment ?? null,
        decisionIp: input.ip ?? null,
      },
    });
    if (!updated.count) throw conflict('El presupuesto ya ha sido respondido');
    await tx.quoteEvent.create({
      data: {
        quoteId: quote.id,
        type: input.decision,
        userId: input.actor.id,
        channel: input.channel,
        actorName: input.name,
        comment: input.comment ?? null,
        ip: input.ip ?? null,
        userAgent: input.userAgent ?? null,
      },
    });
    let transition = null;
    if (quote.ticketId) {
      const ticket = await tx.ticket.findUniqueOrThrow({ where: { id: quote.ticketId } });
      await logActivity(
        tx,
        ticket.id,
        input.actor.id,
        'PRESUPUESTO',
        `Presupuesto ${quote.number} ${input.decision === 'APROBADO' ? 'aceptado' : 'rechazado'} por ${input.name}${input.comment ? `: ${input.comment}` : ''}`,
        { isPublic: true },
      );
      if (input.decision === 'APROBADO' && ['PRESUPUESTO_ENVIADO', 'PENDIENTE_APROBACION', 'PENDIENTE_PRESUPUESTO'].includes(ticket.status)) {
        transition = await applyTransition(tx, ticket, 'PRESUPUESTO_APROBADO', input.actor, {
          requireQualityControl: company.requireQualityControl,
          system: true,
          comment: `Presupuesto ${quote.number} aceptado (${input.channel.toLowerCase()})`,
        });
      }
    }
    return transition;
  });

  if (result) await afterTransition(result.ticket, result.events, input.actor.id ?? '', false);
  if (input.decision === 'APROBADO') {
    await notifyClient('PRESUPUESTO_APROBADO', { clientId: quote.clientId, ticketId: quote.ticketId, quoteId: quote.id });
  }
  const ticket = quote.ticketId ? await prisma.ticket.findUnique({ where: { id: quote.ticketId } }) : null;
  await notifyUsers(
    [quote.createdById, ticket?.assignedTechId].filter((x) => x !== input.actor.id),
    `Presupuesto ${input.decision === 'APROBADO' ? 'aceptado' : 'rechazado'}`,
    `${quote.number}${ticket ? ` · ${ticket.number}` : ''} · ${input.name}`,
    ticket ? `/tickets/${ticket.id}` : `/presupuestos/${quote.id}`,
  );
  return prisma.quote.findUniqueOrThrow({ where: { id: quote.id } });
}

/** Marca el presupuesto como visualizado por el cliente (primer acceso). */
export async function markQuoteViewed(quote: Quote, meta: { ip?: string | null; userAgent?: string | null; channel: DecisionChannel; userId?: string | null }) {
  if (quote.status !== 'ENVIADO') return;
  const company = await getCompany();
  const updated = await prisma.$transaction(async (tx) => {
    const r = await tx.quote.updateMany({ where: { id: quote.id, status: 'ENVIADO' }, data: { status: 'PENDIENTE_APROBACION', viewedAt: new Date() } });
    if (!r.count) return null;
    await tx.quoteEvent.create({ data: { quoteId: quote.id, type: 'VISUALIZADO', channel: meta.channel, ip: meta.ip ?? null, userAgent: meta.userAgent ?? null, userId: meta.userId ?? null } });
    if (quote.ticketId) {
      const ticket = await tx.ticket.findUniqueOrThrow({ where: { id: quote.ticketId } });
      if (ticket.status === 'PRESUPUESTO_ENVIADO') {
        return applyTransition(tx, ticket, 'PENDIENTE_APROBACION', { id: meta.userId ?? null, role: 'CLIENTE' }, {
          requireQualityControl: company.requireQualityControl,
          system: true,
          comment: 'El cliente ha consultado el presupuesto',
        });
      }
    }
    return null;
  });
  if (updated) await afterTransition(updated.ticket, updated.events, meta.userId ?? '', false);
}

export function assertEditable(quote: Quote) {
  if (quote.status !== 'BORRADOR') throw conflict('Solo pueden modificarse presupuestos en borrador. Reabra el presupuesto para editarlo.');
}
