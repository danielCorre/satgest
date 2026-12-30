import { conflict, forbidden } from '../../lib/errors.js';
import { TICKET_STATUS_LABELS } from '../../lib/labels.js';
import type { Tx } from '../../lib/prisma.js';
import type { NotificationEvent, Role, TicketOutcome, TicketStatus } from '../../generated/prisma/enums.js';
import type { Ticket, User } from '../../generated/prisma/client.js';

const TECH: Role[] = ['TECNICO', 'RESPONSABLE_TECNICO', 'ADMIN'];
const LEAD: Role[] = ['RESPONSABLE_TECNICO', 'ADMIN'];
const FRONT: Role[] = ['RECEPCION', 'RESPONSABLE_TECNICO', 'ADMIN'];
const STAFF: Role[] = ['RECEPCION', 'TECNICO', 'RESPONSABLE_TECNICO', 'ADMIN'];

interface Rule {
  to: TicketStatus;
  roles: Role[];
  /** Exige comentario (motivo) al realizar el cambio. */
  comment?: boolean;
  /** Solo puede realizarse desde un proceso específico (entrega con firma, control de calidad). */
  via?: 'delivery' | 'qc';
}

const r = (to: TicketStatus, roles: Role[], opts: Omit<Rule, 'to' | 'roles'> = {}): Rule => ({ to, roles, ...opts });

/** Transiciones permitidas entre estados y roles autorizados para cada una. */
export const TRANSITIONS: Record<TicketStatus, Rule[]> = {
  RECIBIDO: [r('PENDIENTE_DIAGNOSTICO', STAFF), r('EN_DIAGNOSTICO', TECH), r('CANCELADO', FRONT, { comment: true })],
  PENDIENTE_DIAGNOSTICO: [r('EN_DIAGNOSTICO', TECH), r('CANCELADO', FRONT, { comment: true })],
  EN_DIAGNOSTICO: [
    r('PENDIENTE_PRESUPUESTO', TECH),
    r('PENDIENTE_REPUESTOS', TECH),
    r('EN_REPARACION', TECH),
    r('NO_REPARABLE', TECH, { comment: true }),
    r('CANCELADO', FRONT, { comment: true }),
  ],
  PENDIENTE_PRESUPUESTO: [
    r('PRESUPUESTO_ENVIADO', FRONT),
    r('EN_DIAGNOSTICO', TECH),
    r('NO_REPARABLE', TECH, { comment: true }),
    r('CANCELADO', FRONT, { comment: true }),
  ],
  PRESUPUESTO_ENVIADO: [
    r('PENDIENTE_APROBACION', FRONT),
    r('PRESUPUESTO_APROBADO', FRONT),
    r('PENDIENTE_PRESUPUESTO', [...FRONT, 'TECNICO'], { comment: true }),
    r('PENDIENTE_RECOGIDA', FRONT, { comment: true }),
    r('CANCELADO', FRONT, { comment: true }),
  ],
  PENDIENTE_APROBACION: [
    r('PRESUPUESTO_APROBADO', FRONT),
    r('PENDIENTE_PRESUPUESTO', [...FRONT, 'TECNICO'], { comment: true }),
    r('PENDIENTE_RECOGIDA', FRONT, { comment: true }),
    r('CANCELADO', FRONT, { comment: true }),
  ],
  PRESUPUESTO_APROBADO: [r('EN_REPARACION', TECH), r('PENDIENTE_REPUESTOS', TECH)],
  PENDIENTE_REPUESTOS: [r('EN_REPARACION', TECH), r('EN_DIAGNOSTICO', TECH), r('CANCELADO', FRONT, { comment: true })],
  EN_REPARACION: [r('EN_PRUEBAS', TECH), r('PENDIENTE_REPUESTOS', TECH), r('NO_REPARABLE', TECH, { comment: true })],
  EN_PRUEBAS: [r('REPARADO', TECH), r('EN_REPARACION', TECH, { comment: true })],
  REPARADO: [r('PENDIENTE_RECOGIDA', LEAD, { via: 'qc' }), r('EN_REPARACION', LEAD, { comment: true, via: 'qc' })],
  PENDIENTE_RECOGIDA: [r('ENTREGADO', FRONT, { via: 'delivery' })],
  NO_REPARABLE: [r('PENDIENTE_RECOGIDA', [...FRONT, 'TECNICO']), r('ENTREGADO', FRONT, { via: 'delivery' })],
  CANCELADO: [r('PENDIENTE_RECOGIDA', FRONT), r('ENTREGADO', FRONT, { via: 'delivery' })],
  ENTREGADO: [],
};

export const CLOSED_STATUSES: TicketStatus[] = ['ENTREGADO', 'CANCELADO'];
export const FINAL_STATUSES: TicketStatus[] = ['ENTREGADO', 'CANCELADO', 'NO_REPARABLE'];
export const OPEN_STATUSES = (Object.keys(TRANSITIONS) as TicketStatus[]).filter((s) => !CLOSED_STATUSES.includes(s));
/** Estados en los que el trabajo depende del taller (para el cálculo de retrasos). */
export const WORKSHOP_STATUSES: TicketStatus[] = [
  'RECIBIDO',
  'PENDIENTE_DIAGNOSTICO',
  'EN_DIAGNOSTICO',
  'PENDIENTE_PRESUPUESTO',
  'PRESUPUESTO_APROBADO',
  'PENDIENTE_REPUESTOS',
  'EN_REPARACION',
  'EN_PRUEBAS',
  'REPARADO',
];

interface Options {
  requireQualityControl: boolean;
}

/** Comprueba si el usuario puede mover el ticket a `to` (sin efectos). */
export function checkTransition(ticket: Pick<Ticket, 'status' | 'assignedTechId'>, to: TicketStatus, user: Pick<User, 'id' | 'role'>, opts: Options, via?: Rule['via']) {
  const rule = TRANSITIONS[ticket.status].find((x) => x.to === to);
  if (!rule) return { ok: false as const, reason: `No se puede pasar de "${TICKET_STATUS_LABELS[ticket.status]}" a "${TICKET_STATUS_LABELS[to]}"` };
  let roles = rule.roles;
  // Si el control de calidad no es obligatorio, el técnico puede dejar el equipo listo para recoger.
  if (ticket.status === 'REPARADO' && to === 'PENDIENTE_RECOGIDA' && !opts.requireQualityControl) roles = [...roles, 'TECNICO'];
  if (!roles.includes(user.role)) return { ok: false as const, reason: 'Su rol no permite este cambio de estado' };
  if (user.role === 'TECNICO' && ticket.assignedTechId && ticket.assignedTechId !== user.id) {
    return { ok: false as const, reason: 'Solo el técnico asignado puede cambiar el estado' };
  }
  if (rule.via && rule.via !== via && !(rule.via === 'qc' && !opts.requireQualityControl && to === 'PENDIENTE_RECOGIDA')) {
    return { ok: false as const, reason: rule.via === 'delivery' ? 'Utilice el proceso de entrega' : 'Utilice el control de calidad' };
  }
  return { ok: true as const, rule };
}

/** Transiciones que el usuario puede iniciar desde la ficha del ticket. */
export function allowedTransitions(ticket: Pick<Ticket, 'status' | 'assignedTechId'>, user: Pick<User, 'id' | 'role'>, opts: Options) {
  return TRANSITIONS[ticket.status]
    .map((rule) => ({ rule, check: checkTransition(ticket, rule.to, user, opts, rule.via) }))
    .filter((x) => x.check.ok)
    .map(({ rule }) => ({ to: rule.to, label: TICKET_STATUS_LABELS[rule.to], requiresComment: !!rule.comment, via: rule.via ?? null }));
}

export interface TransitionResult {
  ticket: Ticket;
  events: NotificationEvent[];
}

/**
 * Aplica un cambio de estado dentro de una transacción:
 * historial, línea de tiempo, marcas de tiempo, resultado y eventos de notificación.
 * Usa control de concurrencia optimista (el estado no debe haber cambiado entretanto).
 */
export async function applyTransition(
  tx: Tx,
  ticket: Ticket,
  to: TicketStatus,
  user: { id: string | null; role: Role },
  opts: Options & { comment?: string | null; via?: Rule['via']; system?: boolean; extra?: Partial<Ticket> },
): Promise<TransitionResult> {
  if (!opts.system) {
    if (!user.id) throw forbidden();
    const check = checkTransition(ticket, to, { id: user.id, role: user.role }, opts, opts.via);
    if (!check.ok) throw forbidden(check.reason);
    if (check.rule.comment && !opts.comment?.trim()) throw conflict('Debe indicar el motivo del cambio de estado');
  }
  const from = ticket.status;
  const now = new Date();
  const data: Record<string, unknown> = { status: to, ...(opts.extra ?? {}) };
  let outcome: TicketOutcome | null | undefined;

  if (from === 'EN_DIAGNOSTICO' && !ticket.diagnosedAt && to !== 'CANCELADO') data.diagnosedAt = now;
  if (to === 'EN_DIAGNOSTICO' && !ticket.assignedTechId && user.id && ['TECNICO', 'RESPONSABLE_TECNICO'].includes(user.role)) {
    data.assignedTechId = user.id;
    data.acceptedAt = now;
  }
  if (to === 'REPARADO') {
    data.repairedAt = now;
    outcome = 'REPARADO';
  }
  if (to === 'NO_REPARABLE') outcome = 'NO_REPARABLE';
  if (to === 'CANCELADO') {
    outcome = 'CANCELADO';
    data.closedAt = now;
  }
  if (to === 'PENDIENTE_RECOGIDA' && (from === 'PRESUPUESTO_ENVIADO' || from === 'PENDIENTE_APROBACION')) outcome = 'PRESUPUESTO_RECHAZADO';
  if (to === 'EN_REPARACION' && (from === 'EN_PRUEBAS' || from === 'REPARADO')) outcome = null;
  if (from === 'REPARADO' && opts.via === 'qc') {
    data.qcById = user.id;
    data.qcAt = now;
    data.qcNotes = opts.comment ?? null;
  }
  if (to === 'ENTREGADO') {
    data.deliveredAt = now;
    data.closedAt = now;
  }
  if (outcome !== undefined) data.outcome = outcome;

  const updated = await tx.ticket.updateMany({ where: { id: ticket.id, status: from }, data });
  if (updated.count === 0) throw conflict('El ticket ha sido modificado por otro usuario. Recargue la página.');

  await tx.ticketStatusHistory.create({
    data: { ticketId: ticket.id, fromStatus: from, toStatus: to, userId: user.id, comment: opts.comment ?? null },
  });
  await tx.ticketActivity.create({
    data: {
      ticketId: ticket.id,
      userId: user.id,
      type: 'CAMBIO_ESTADO',
      isPublic: true,
      content: `Estado: ${TICKET_STATUS_LABELS[from]} → ${TICKET_STATUS_LABELS[to]}`,
      meta: { from, to, comment: opts.comment ?? null },
    },
  });

  const events: NotificationEvent[] = [];
  if (from === 'EN_DIAGNOSTICO' && ['PENDIENTE_PRESUPUESTO', 'PENDIENTE_REPUESTOS', 'EN_REPARACION', 'NO_REPARABLE'].includes(to)) {
    events.push('DIAGNOSTICO_COMPLETADO');
  }
  if (to === 'REPARADO') events.push('REPARACION_TERMINADA');
  if (to === 'PENDIENTE_RECOGIDA') events.push('LISTO_PARA_RECOGER');
  if (to === 'ENTREGADO') events.push('EQUIPO_ENTREGADO');

  const fresh = await tx.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  return { ticket: fresh, events };
}
