import { isTechnician } from '../core/permissions';
import { doc, getDoc, type DocumentSnapshot } from 'firebase/firestore';
import type { Ctx, Profile } from '../core/context';
import { DAY, nowIso, plain, ref } from '../core/db';
import { conflict, forbidden, notFound } from '../core/errors';
import { LiveIndex } from '../core/live';
import { TICKET_STATUS_LABELS } from '../core/labels';
import { can } from '../core/router';
import type { Tx, Writer } from '../core/tx';
import type { AccessCodeType, ActivityType, IncidentType, NotificationEvent, Role, TicketOutcome, TicketPriority, TicketStatus } from '../core/types';
import { getCompany, logActivity, notifyRoles, notifyUsers, userRef } from './shared';

type Ref = { id: string; name: string } | null;

export interface TicketDoc {
  id: string;
  number: string;
  trackingCode: string;
  /** Vista del ticket para el portal del cliente: `tracking/{number}_{trackingCode}` (no es pública). */
  trackingId: string;
  /** Fragmento del índice resumen (mes de entrada). */
  indexKey: string;
  clientId: string;
  deviceId: string;
  branchId: string | null;
  departmentId: string | null;
  assignedTechId: string | null;
  createdById: string;
  client: { id: string; code: string; name: string; email: string | null; center: string | null; anonymizedAt: string | null };
  device: { id: string; brand: string; model: string; serialNumber: string | null; inventoryNumber: string | null; categoryId: string; category: { id?: string; name: string } };
  assignedTech: { id: string; name: string; color: string | null } | null;
  createdBy: Ref;
  deliveredBy: Ref;
  qcBy: Ref;
  branch: Ref;
  department: Ref;
  receivedAt: string;
  incidentType: IncidentType;
  priority: TicketPriority;
  status: TicketStatus;
  problemDescription: string;
  initialDiagnosis: string | null;
  accessoriesReceived: string | null;
  conservationState: string | null;
  accessCodeType: AccessCodeType | null;
  hasAccessCode: boolean;
  accessCodeRemovedAt: string | null;
  internalNotes: string | null;
  publicNotes: string | null;
  estimatedDate: string | null;
  authorizedAmount: number | null;
  dataBackupRequested: boolean;
  outcome: TicketOutcome | null;
  isWarranty: boolean;
  parentTicket: { id: string; number: string } | null;
  warrantyClaimId: string | null;
  warrantyClaim: { id: string; endDate: string; ticket: { id: string; number: string } } | null;
  acceptedAt: string | null;
  diagnosedAt: string | null;
  repairedAt: string | null;
  closedAt: string | null;
  deliveredAt: string | null;
  deliveredById: string | null;
  deliveredToName: string | null;
  deliveryNotes: string | null;
  qcById: string | null;
  qcAt: string | null;
  qcNotes: string | null;
  overdueNotifiedAt: string | null;
  unreadClientMessages: number;
  createdAt: string;
  updatedAt: string;
  statusHistory: { id: string; fromStatus: TicketStatus | null; toStatus: TicketStatus; comment: string | null; createdAt: string; user: Ref }[];
  technicalReport: {
    detectedProblem: string | null;
    cause: string | null;
    diagnosis: string | null;
    solution: string | null;
    replacedComponents: string | null;
    testsSummary: string | null;
    finalResult: string | null;
    recommendations: string | null;
    updatedAt: string;
    updatedBy: { name: string } | null;
  } | null;
  tests: { id: string; description: string; passed: boolean; notes: string | null; createdAt: string; user: Ref }[];
  timeEntries: { id: string; startedAt: string; endedAt: string | null; minutes: number; description: string | null; user: { id: string; name: string } }[];
  materials: { id: string; description: string; quantity: number; unitPrice: number; createdAt: string; addedBy: { name: string } | null }[];
  attachments: Attachment[];
  quotes: { id: string; number: string; status: string; total: number; issueDate: string; validUntil: string }[];
  warranty: Warranty | null;
  childTickets: { id: string; number: string; status: TicketStatus }[];
}

export interface Attachment {
  id: string;
  kind: string;
  filename: string;
  mimeType: string;
  size: number;
  caption: string | null;
  isPublic: boolean;
  createdAt: string;
  uploadedBy: { name: string } | null;
}

export interface Warranty {
  id: string;
  ticketId: string;
  deviceId: string;
  clientId: string;
  startDate: string;
  endDate: string;
  terms: string | null;
  status: 'ACTIVA' | 'ANULADA';
  voidReason: string | null;
  createdAt: string;
  claims: number;
}

// ───────────────────────── Estados ─────────────────────────

const TECH: Role[] = ['TECNICO', 'RESPONSABLE_TECNICO', 'ADMIN'];
const LEAD: Role[] = ['RESPONSABLE_TECNICO', 'ADMIN'];
const FRONT: Role[] = ['RECEPCION', 'RESPONSABLE_TECNICO', 'ADMIN'];
const STAFF: Role[] = ['RECEPCION', 'TECNICO', 'RESPONSABLE_TECNICO', 'ADMIN'];

interface Rule {
  to: TicketStatus;
  roles: Role[];
  comment?: boolean;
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
  PENDIENTE_PRESUPUESTO: [r('PRESUPUESTO_ENVIADO', FRONT), r('EN_DIAGNOSTICO', TECH), r('NO_REPARABLE', TECH, { comment: true }), r('CANCELADO', FRONT, { comment: true })],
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
type Actor = { id: string | null; role: Role; name?: string };

export function checkTransition(ticket: Pick<TicketDoc, 'status' | 'assignedTechId'>, to: TicketStatus, user: { id: string; role: Role }, opts: Options, via?: Rule['via']) {
  const rule = TRANSITIONS[ticket.status].find((x) => x.to === to);
  if (!rule) return { ok: false as const, reason: `No se puede pasar de "${TICKET_STATUS_LABELS[ticket.status]}" a "${TICKET_STATUS_LABELS[to]}"` };
  let roles = rule.roles;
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

export function allowedTransitions(ticket: Pick<TicketDoc, 'status' | 'assignedTechId'>, user: { id: string; role: Role }, opts: Options) {
  return TRANSITIONS[ticket.status]
    .map((rule) => ({ rule, check: checkTransition(ticket, rule.to, user, opts, rule.via) }))
    .filter((x) => x.check.ok)
    .map(({ rule }) => ({ to: rule.to, label: TICKET_STATUS_LABELS[rule.to], requiresComment: !!rule.comment, via: rule.via ?? null }));
}

/**
 * Aplica un cambio de estado sobre el documento (dentro de una transacción que lo ha leído):
 * historial, línea de tiempo, marcas de tiempo, resultado y eventos de notificación.
 */
export function applyTransition(
  w: Writer,
  ctx: Ctx,
  t: TicketDoc,
  to: TicketStatus,
  user: Actor,
  opts: Options & { comment?: string | null; via?: Rule['via']; system?: boolean; extra?: Partial<TicketDoc> },
): NotificationEvent[] {
  if (!opts.system) {
    if (!user.id) throw forbidden();
    const check = checkTransition(t, to, { id: user.id, role: user.role }, opts, opts.via);
    if (!check.ok) throw forbidden(check.reason);
    if (check.rule.comment && !opts.comment?.trim()) throw conflict('Debe indicar el motivo del cambio de estado');
  }
  const from = t.status;
  const now = nowIso();
  Object.assign(t, opts.extra ?? {});
  t.status = to;
  let outcome: TicketOutcome | null | undefined;
  if (from === 'EN_DIAGNOSTICO' && !t.diagnosedAt && to !== 'CANCELADO') t.diagnosedAt = now;
  if (to === 'EN_DIAGNOSTICO' && !t.assignedTechId && user.id && isTechnician(user.role)) {
    t.assignedTechId = user.id;
    t.assignedTech = { id: user.id, name: user.name ?? '', color: null };
    t.acceptedAt = now;
  }
  if (to === 'REPARADO') {
    t.repairedAt = now;
    outcome = 'REPARADO';
  }
  if (to === 'NO_REPARABLE') outcome = 'NO_REPARABLE';
  if (to === 'CANCELADO') {
    outcome = 'CANCELADO';
    t.closedAt = now;
  }
  if (to === 'PENDIENTE_RECOGIDA' && (from === 'PRESUPUESTO_ENVIADO' || from === 'PENDIENTE_APROBACION')) outcome = 'PRESUPUESTO_RECHAZADO';
  if (to === 'EN_REPARACION' && (from === 'EN_PRUEBAS' || from === 'REPARADO')) outcome = null;
  if (from === 'REPARADO' && opts.via === 'qc') {
    t.qcById = user.id;
    t.qcBy = user.id ? { id: user.id, name: user.name ?? '' } : null;
    t.qcAt = now;
    t.qcNotes = opts.comment ?? null;
  }
  if (to === 'ENTREGADO') {
    t.deliveredAt = now;
    t.closedAt = now;
  }
  if (outcome !== undefined) t.outcome = outcome;
  const actor = user.id ? { id: user.id, name: user.name ?? '' } : null;
  t.statusHistory = [...t.statusHistory, { id: crypto.randomUUID(), fromStatus: from, toStatus: to, comment: opts.comment ?? null, createdAt: now, user: actor }];
  logActivity(w, ctx, t, 'CAMBIO_ESTADO', `Estado: ${TICKET_STATUS_LABELS[from]} → ${TICKET_STATUS_LABELS[to]}`, {
    isPublic: true,
    meta: { from, to, comment: opts.comment ?? null },
    user: actor,
  });

  const events: NotificationEvent[] = [];
  if (from === 'EN_DIAGNOSTICO' && ['PENDIENTE_PRESUPUESTO', 'PENDIENTE_REPUESTOS', 'EN_REPARACION', 'NO_REPARABLE'].includes(to)) events.push('DIAGNOSTICO_COMPLETADO');
  if (to === 'REPARADO') events.push('REPARACION_TERMINADA');
  if (to === 'PENDIENTE_RECOGIDA') events.push('LISTO_PARA_RECOGER');
  if (to === 'ENTREGADO') events.push('EQUIPO_ENTREGADO');
  return events;
}

/** Avisos internos tras un cambio de estado (se añaden al mismo lote o transacción). */
export async function staffAfterTransition(w: Writer, ctx: Ctx, t: TicketDoc, actorId: string | null) {
  const link = `/tickets/${t.id}`;
  const label = `${t.number}: ${TICKET_STATUS_LABELS[t.status]}`;
  if (t.status === 'REPARADO' && (await getCompany(ctx)).requireQualityControl) {
    await notifyRoles(w, ctx, ['RESPONSABLE_TECNICO'], 'Reparación pendiente de control de calidad', label, link, actorId);
  }
  if (t.status === 'PENDIENTE_RECOGIDA') await notifyRoles(w, ctx, ['RECEPCION'], 'Equipo listo para entregar', label, link, actorId);
  if (t.status === 'PENDIENTE_REPUESTOS') await notifyRoles(w, ctx, ['RESPONSABLE_TECNICO'], 'Ticket a la espera de repuestos', label, link, actorId);
  if (['PRESUPUESTO_APROBADO', 'EN_REPARACION'].includes(t.status) && t.assignedTechId && t.assignedTechId !== actorId) {
    notifyUsers(w, ctx, [t.assignedTechId], t.status === 'PRESUPUESTO_APROBADO' ? 'Presupuesto aprobado: puede iniciar la reparación' : 'Ticket devuelto a reparación', label, link);
  }
}

// ───────────────────────── Índice resumen ─────────────────────────

export interface TicketSummary {
  id: string;
  number: string;
  status: TicketStatus;
  priority: TicketPriority;
  incidentType: IncidentType;
  outcome: TicketOutcome | null;
  receivedAt: string;
  estimatedDate: string | null;
  acceptedAt: string | null;
  repairedAt: string | null;
  closedAt: string | null;
  deliveredAt: string | null;
  updatedAt: string;
  createdAt: string;
  isWarranty: boolean;
  problemDescription: string;
  clientId: string;
  deviceId: string;
  categoryId: string;
  assignedTechId: string | null;
  branchId: string | null;
  departmentId: string | null;
  unreadClientMessages: number;
  client: { id: string; name: string; code: string; center: string | null };
  device: { id: string; brand: string; model: string; serialNumber: string | null; category: { name: string } };
  assignedTech: { id: string; name: string; color: string | null } | null;
  branch: Ref;
  warranty: Pick<Warranty, 'id' | 'startDate' | 'endDate' | 'status' | 'voidReason' | 'terms' | 'createdAt' | 'claims'> | null;
  /** Tiempo registrado: [usuario, inicio, minutos]. */
  time: [string, string, number][];
  materialsQty: number;
  hasAccessCode: boolean;
  overdueNotifiedAt: string | null;
}

export function summarize(t: TicketDoc): TicketSummary {
  return {
    id: t.id,
    number: t.number,
    status: t.status,
    priority: t.priority,
    incidentType: t.incidentType,
    outcome: t.outcome,
    receivedAt: t.receivedAt,
    estimatedDate: t.estimatedDate,
    acceptedAt: t.acceptedAt,
    repairedAt: t.repairedAt,
    closedAt: t.closedAt,
    deliveredAt: t.deliveredAt,
    updatedAt: t.updatedAt,
    createdAt: t.createdAt,
    isWarranty: t.isWarranty,
    problemDescription: t.problemDescription.slice(0, 240),
    clientId: t.clientId,
    deviceId: t.deviceId,
    categoryId: t.device.categoryId,
    assignedTechId: t.assignedTechId,
    branchId: t.branchId,
    departmentId: t.departmentId,
    unreadClientMessages: t.unreadClientMessages ?? 0,
    client: { id: t.client.id, name: t.client.name, code: t.client.code, center: t.client.center ?? null },
    device: { id: t.device.id, brand: t.device.brand, model: t.device.model, serialNumber: t.device.serialNumber, category: { name: t.device.category.name } },
    assignedTech: t.assignedTech,
    branch: t.branch,
    warranty: t.warranty
      ? { id: t.warranty.id, startDate: t.warranty.startDate, endDate: t.warranty.endDate, status: t.warranty.status, voidReason: t.warranty.voidReason, terms: t.warranty.terms, createdAt: t.warranty.createdAt, claims: t.warranty.claims }
      : null,
    time: t.timeEntries.filter((e) => e.endedAt).map((e) => [e.user.id, e.startedAt, e.minutes]),
    materialsQty: t.materials.reduce((s, m) => s + m.quantity, 0),
    hasAccessCode: t.hasAccessCode,
    overdueNotifiedAt: t.overdueNotifiedAt ?? null,
  };
}

export const ticketIndex = (ctx: Ctx) => {
  if (!ctx.live.ticketIndex) ctx.live.ticketIndex = new LiveIndex<TicketSummary>(ctx, 'ticketIndex') as never;
  return ctx.live.ticketIndex as unknown as LiveIndex<TicketSummary>;
};

export const isOverdue = (t: { estimatedDate: string | null; status: TicketStatus }) =>
  !!t.estimatedDate && new Date(t.estimatedDate).getTime() < Date.now() && WORKSHOP_STATUSES.includes(t.status);

// ───────────────────────── Vista del cliente (portal) ─────────────────────────

/** Lo que ve el cliente de su reparación en el portal. Sin notas internas, costes ni códigos. */
export function publicView(t: TicketDoc) {
  const rep = t.technicalReport;
  const showAll = ['ENTREGADO', 'PENDIENTE_RECOGIDA', 'REPARADO'].includes(t.status);
  return {
    ticketId: t.id,
    number: t.number,
    clientId: t.clientId,
    deviceId: t.deviceId,
    status: t.status,
    statusLabel: TICKET_STATUS_LABELS[t.status],
    receivedAt: t.receivedAt,
    estimatedDate: t.estimatedDate,
    deliveredAt: t.deliveredAt,
    problemDescription: t.problemDescription,
    publicNotes: t.publicNotes,
    accessoriesReceived: t.accessoriesReceived,
    outcome: t.outcome,
    isWarranty: t.isWarranty,
    anonymized: !!t.client.anonymizedAt,
    device: { id: t.device.id, category: t.device.category.name, brand: t.device.brand, model: t.device.model, serialNumber: t.device.serialNumber },
    report: rep
      ? showAll
        ? { diagnosis: rep.diagnosis, solution: rep.solution, recommendations: rep.recommendations, finalResult: rep.finalResult }
        : { diagnosis: rep.diagnosis, solution: null, recommendations: null, finalResult: null }
      : null,
    history: t.statusHistory.map((h) => ({ status: h.toStatus, label: TICKET_STATUS_LABELS[h.toStatus], at: h.createdAt })),
    attachments: t.attachments.filter((a) => a.isPublic).map((a) => ({ id: a.id, kind: a.kind, filename: a.filename, mimeType: a.mimeType, caption: a.caption })),
    warranty: t.warranty ? { startDate: t.warranty.startDate, endDate: t.warranty.endDate, status: t.warranty.status, terms: t.warranty.terms } : null,
    updatedAt: t.updatedAt,
  };
}

/**
 * Vista del portal de los tickets creados sin ella (periodo de uso solo interno): identificador
 * fijo derivado del del ticket, para que varias sesiones que lo preparen a la vez coincidan.
 * Lo protegen las reglas (solo lo leen el personal y el cliente del ticket).
 */
export function ensureTracking(t: TicketDoc) {
  if (t.trackingId) return false;
  t.trackingCode = t.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8).toUpperCase();
  t.trackingId = `${t.number}_${t.trackingCode}`;
  return true;
}

/** Guarda el ticket completo, su resumen y la vista del portal en la misma escritura. */
export function saveTicket(w: Writer, ctx: Ctx, t: TicketDoc, opts: { touch?: boolean } = {}) {
  if (opts.touch !== false) t.updatedAt = nowIso();
  ensureTracking(t);
  const { id: _id, ...data } = t;
  w.set(ref(ctx, 'tickets', t.id), data);
  ticketIndex(ctx).put(w, t.indexKey, t.id, summarize(t));
  w.set(ref(ctx, 'tracking', t.trackingId), publicView(t), { merge: true });
}

/** Fragmento mensual del índice (AAAA-MM): cada documento queda muy por debajo de 1 MiB. */
export const newIndexKey = (receivedAt: string) => receivedAt.slice(0, 7);

// ───────────────────────── Acceso ─────────────────────────

export const docToTicket = (s: DocumentSnapshot): TicketDoc => plain({ ...(s.data() as TicketDoc), id: s.id });

/** Los técnicos (sin «ver todos») solo ven sus tickets y los que no tienen técnico. */
export function assertVisible(user: Profile, t: Pick<TicketDoc, 'assignedTechId'>) {
  if (can(user, 'tickets.viewAll')) return;
  if (t.assignedTechId && t.assignedTechId !== user.id) throw forbidden('Este ticket está asignado a otro técnico');
}

export async function loadTicket(ctx: Ctx, user: Profile, id: string, tx?: Tx): Promise<TicketDoc> {
  const r = doc(ctx.db, 'tickets', id);
  const s = tx ? await tx.get(r) : await getDoc(r);
  if (!s.exists()) throw notFound('Ticket');
  const t = docToTicket(s);
  assertVisible(user, t);
  return t;
}

/** El trabajo técnico solo lo realiza el técnico asignado (o responsables/administración). */
export function assertCanWork(user: Profile, t: TicketDoc) {
  if (!can(user, 'tech.work')) throw forbidden();
  if (user.role === 'TECNICO' && t.assignedTechId !== user.id) {
    throw forbidden(t.assignedTechId ? 'El ticket está asignado a otro técnico' : 'Acepte el trabajo antes de registrar actuaciones');
  }
  if (t.status === 'ENTREGADO') throw forbidden('El ticket está cerrado (equipo entregado)');
}

export const actor = (u: Profile) => ({ id: u.id, role: u.role, name: u.name });
export { userRef };
export type { ActivityType };
export const daysFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString();
