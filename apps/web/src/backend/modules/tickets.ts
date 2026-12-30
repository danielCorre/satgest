import { collection, doc, getDoc, getDocs, orderBy, query, where } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx, Profile } from '../core/context';
import { DAY, nowIso, plain, randomCode, ref, ticketNumber } from '../core/db';
import { badRequest, conflict, forbidden, notFound } from '../core/errors';
import { csvEnum, matches, optDate, optStr, paged, paginationSchema, parse, reqStr, sortBy } from '../core/http';
import { INCIDENT_LABELS, PRIORITY_LABELS, TICKET_STATUS_LABELS } from '../core/labels';
import { can, FileResult, Router } from '../core/router';
import { batched, transact, type Tx, type Writer } from '../core/tx';
import { IncidentTypeValues, TicketPriorityValues, TicketStatusValues, type NotificationEvent, type TicketStatus } from '../core/types';
import { clientCopy, getClient, nextCounter, type ClientDoc } from './clients';
import { getDevice, type DeviceDoc } from './devices';
import { exportRows } from './export';
import { attachmentOf, dataUrlToBlob, prepareFile, storeFile } from './files';
import { audit, diff, getCompany, getUsers, logActivity, notifyClient, notifyUsers, portalUserIds } from './shared';
import {
  actor,
  allowedTransitions,
  applyTransition,
  assertCanWork,
  assertVisible,
  CLOSED_STATUSES,
  docToTicket,
  isOverdue,
  loadTicket,
  newIndexKey,
  OPEN_STATUSES,
  saveTicket,
  staffAfterTransition,
  ticketIndex,
  WORKSHOP_STATUSES,
  type TicketDoc,
  type TicketSummary,
} from './tickets-core';

const ACCESS_TYPES = ['PIN', 'CONTRASENA', 'PATRON', 'OTRO'] as const;

// ───────────────────────── Listado ─────────────────────────

const listSchema = paginationSchema.extend({
  status: csvEnum(TicketStatusValues),
  priority: csvEnum(TicketPriorityValues),
  techId: z.string().optional(),
  branchId: z.string().optional(),
  departmentId: z.string().optional(),
  clientId: z.string().optional(),
  deviceId: z.string().optional(),
  categoryId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  open: z.enum(['true', 'false']).optional(),
  overdue: z.enum(['true']).optional(),
  warranty: z.enum(['true', 'false']).optional(),
  pendingAcceptance: z.enum(['true']).optional(),
  intakeLinkId: z.string().optional(),
  export: z.enum(['csv', 'xlsx']).optional(),
});

/** Los técnicos (sin «ver todos») solo ven sus tickets y los no asignados. */
export const inScope = (user: Profile) => (t: { assignedTechId: string | null }) =>
  can(user, 'tickets.viewAll') || !t.assignedTechId || t.assignedTechId === user.id;

export function filterTickets(all: TicketSummary[], user: Profile, q: z.infer<typeof listSchema>) {
  const from = q.from?.getTime();
  const to = q.to ? q.to.getTime() + 86_399_999 : undefined;
  let rows = all.filter(inScope(user)).filter((t) => {
    if (q.status?.length && !q.status.includes(t.status)) return false;
    if (q.open === 'true' && !OPEN_STATUSES.includes(t.status)) return false;
    if (q.open === 'false' && !CLOSED_STATUSES.includes(t.status)) return false;
    if (q.priority?.length && !q.priority.includes(t.priority)) return false;
    if (q.techId === 'none' ? t.assignedTechId : q.techId === 'me' ? t.assignedTechId !== user.id : q.techId && t.assignedTechId !== q.techId) return false;
    if (q.branchId && t.branchId !== q.branchId) return false;
    if (q.departmentId && t.departmentId !== q.departmentId) return false;
    if (q.clientId && t.clientId !== q.clientId) return false;
    if (q.deviceId && t.deviceId !== q.deviceId) return false;
    if (q.intakeLinkId === 'any' ? !t.intakeLinkId : q.intakeLinkId && t.intakeLinkId !== q.intakeLinkId) return false;
    if (q.categoryId && t.categoryId !== q.categoryId) return false;
    const rec = new Date(t.receivedAt).getTime();
    if (from !== undefined && rec < from) return false;
    if (to !== undefined && rec > to) return false;
    if (q.overdue && !isOverdue(t)) return false;
    if (q.warranty && t.isWarranty !== (q.warranty === 'true')) return false;
    if (q.pendingAcceptance && !(t.assignedTechId === user.id && !t.acceptedAt && OPEN_STATUSES.includes(t.status))) return false;
    return true;
  });
  if (q.q) {
    const term = q.q.trim();
    const digits = term.replace(/\D/g, '');
    rows = rows.filter(
      (t) =>
        matches(term, t.number, t.problemDescription, t.client.name, t.client.taxId, t.device.serialNumber, t.device.brand, t.device.model) ||
        (digits.length >= 4 && !!t.client.phone?.replace(/\D/g, '').includes(digits)),
    );
  }
  return rows;
}

const PRIORITY_ORDER = { BAJA: 0, NORMAL: 1, ALTA: 2, URGENTE: 3, CRITICA: 4 } as Record<string, number>;
const listRow = (t: TicketSummary) => ({ ...t, overdue: isOverdue(t), time: undefined });

// ───────────────────────── Alta ─────────────────────────

export const createSchema = z.object({
  clientId: reqStr(40, 'Seleccione el cliente'),
  deviceId: reqStr(40, 'Seleccione el equipo'),
  incidentType: z.enum(IncidentTypeValues).default('HARDWARE'),
  priority: z.enum(TicketPriorityValues).default('NORMAL'),
  problemDescription: reqStr(5000, 'Describa el problema'),
  initialDiagnosis: optStr(5000),
  accessoriesReceived: optStr(1000),
  conservationState: optStr(1000),
  accessCodeType: z.enum(ACCESS_TYPES).nullable().optional(),
  accessCode: optStr(200),
  internalNotes: optStr(5000),
  publicNotes: optStr(5000),
  estimatedDate: optDate,
  authorizedAmount: z.coerce.number().min(0).max(100000).nullable().optional(),
  dataBackupRequested: z.boolean().default(false),
  assignedTechId: optStr(40),
  departmentId: optStr(40),
  branchId: optStr(40),
  warrantyClaimId: optStr(40),
  queueForDiagnosis: z.boolean().default(true),
  notifyClient: z.boolean().default(true),
  receptionSignature: optStr(3_000_000),
});
export type CreateTicket = z.infer<typeof createSchema>;

/** Prepara las comprobaciones previas al alta (fuera de la transacción). */
export async function prepareTicket(ctx: Ctx, data: CreateTicket) {
  const [device, client] = await Promise.all([getDevice(ctx, data.deviceId).catch(() => null), getClient(ctx, data.clientId).catch(() => null)]);
  if (!device || device.clientId !== data.clientId) throw badRequest('El equipo no pertenece al cliente seleccionado');
  if (!client || client.anonymizedAt) throw badRequest('Cliente no válido');
  let warranty: TicketSummary | null = null;
  if (data.warrantyClaimId) {
    const orig = await ticketIndex(ctx).get(data.warrantyClaimId);
    if (!orig?.warranty || orig.deviceId !== device.id) throw badRequest('La garantía no corresponde a este equipo');
    if (orig.warranty.status !== 'ACTIVA' || new Date(orig.warranty.endDate) < new Date()) throw badRequest('La garantía no está vigente');
    warranty = orig;
  }
  let tech: Profile | null = null;
  if (data.assignedTechId) {
    tech = (await getUsers(ctx)).find((u) => u.id === data.assignedTechId && u.active && ['TECNICO', 'RESPONSABLE_TECNICO'].includes(u.role)) ?? null;
    if (!tech) throw badRequest('Técnico no válido');
  }
  return { device, client, warranty, tech };
}

/** Alta del ticket dentro de una transacción. Devuelve el ticket y los eventos a notificar. */
export async function createTicketTx(
  t: Tx,
  ctx: Ctx,
  user: Profile,
  data: CreateTicket,
  pre: Awaited<ReturnType<typeof prepareTicket>>,
  extra: { intakeLink?: { id: string; name: string } | null; signatureFileId?: string | null; signature?: ReturnType<typeof attachmentOf> | null; system?: string } = {},
) {
  const company = await getCompany(ctx);
  const catalog = await import('./shared').then((m) => m.getCatalog(ctx));
  const { device, client, warranty, tech } = pre;
  const year = new Date().getFullYear();
  const seq = await nextCounter(t, ctx, `ticket-${year}`);
  const now = nowIso();
  const number = ticketNumber(year, seq);
  const trackingCode = randomCode(8);
  const branchId = data.branchId ?? user.branchId ?? null;
  const branch = catalog.branches.find((b) => b.id === branchId);
  const department = catalog.departments.find((d) => d.id === data.departmentId);
  const tk: TicketDoc = {
    id: doc(collection(ctx.db, 'tickets')).id,
    number,
    trackingCode,
    trackingId: `${number}_${trackingCode}`,
    indexKey: newIndexKey(now),
    clientId: client.id,
    deviceId: device.id,
    branchId,
    departmentId: data.departmentId ?? null,
    assignedTechId: tech?.id ?? null,
    createdById: user.id,
    intakeLinkId: extra.intakeLink?.id ?? null,
    client: clientCopy(client),
    device: { id: device.id, brand: device.brand, model: device.model, serialNumber: device.serialNumber, inventoryNumber: device.inventoryNumber, categoryId: device.categoryId, category: device.category },
    assignedTech: tech ? { id: tech.id, name: tech.name, color: tech.color } : null,
    createdBy: { id: user.id, name: user.name },
    deliveredBy: null,
    qcBy: null,
    branch: branch ? { id: branch.id, name: branch.name } : null,
    department: department ? { id: department.id, name: department.name } : null,
    intakeLink: extra.intakeLink ?? null,
    receivedAt: now,
    incidentType: warranty ? 'GARANTIA' : data.incidentType,
    priority: data.priority,
    status: 'RECIBIDO',
    problemDescription: data.problemDescription,
    initialDiagnosis: data.initialDiagnosis ?? null,
    // Si recepción no los indica, se toman los registrados en la ficha del equipo.
    accessoriesReceived: data.accessoriesReceived ?? device.accessories,
    conservationState: data.conservationState ?? device.physicalCondition,
    accessCodeType: data.accessCode ? (data.accessCodeType ?? 'CONTRASENA') : null,
    hasAccessCode: !!data.accessCode,
    accessCodeRemovedAt: null,
    internalNotes: data.internalNotes ?? null,
    publicNotes: data.publicNotes ?? null,
    estimatedDate: (data.estimatedDate ?? new Date(Date.now() + company.defaultRepairDays * DAY)).toISOString(),
    authorizedAmount: data.authorizedAmount ?? null,
    dataBackupRequested: data.dataBackupRequested,
    outcome: null,
    isWarranty: !!warranty,
    parentTicket: warranty ? { id: warranty.id, number: warranty.number } : null,
    warrantyClaimId: warranty?.id ?? null,
    warrantyClaim: warranty?.warranty ? { id: warranty.id, endDate: warranty.warranty.endDate, ticket: { id: warranty.id, number: warranty.number } } : null,
    acceptedAt: null,
    diagnosedAt: null,
    repairedAt: null,
    closedAt: null,
    deliveredAt: null,
    deliveredById: null,
    deliveredToName: null,
    deliveredToDocument: null,
    deliveryNotes: null,
    qcById: null,
    qcAt: null,
    qcNotes: null,
    overdueNotifiedAt: null,
    unreadClientMessages: 0,
    createdAt: now,
    updatedAt: now,
    statusHistory: [{ id: crypto.randomUUID(), fromStatus: null, toStatus: 'RECIBIDO', comment: extra.system ?? 'Alta del ticket', createdAt: now, user: { id: user.id, name: user.name } }],
    technicalReport: null,
    tests: [],
    timeEntries: [],
    materials: [],
    attachments: extra.signature ? [extra.signature] : [],
    quotes: [],
    warranty: null,
    childTickets: [],
  };
  logActivity(t, ctx, tk, 'SISTEMA', `Equipo recibido en el servicio técnico${warranty ? ' (reclamación de garantía)' : ''}`, { isPublic: true });
  if (tech) logActivity(t, ctx, tk, 'ASIGNACION', 'Técnico asignado en la recepción');
  if (data.accessCode) t.set(ref(ctx, 'secrets', tk.id), { ticketId: tk.id, type: tk.accessCodeType, code: data.accessCode, assignedTechId: tk.assignedTechId, createdAt: now });
  const events: NotificationEvent[] = [];
  if (data.queueForDiagnosis) {
    events.push(...applyTransition(t, ctx, tk, 'PENDIENTE_DIAGNOSTICO', actor(user), { requireQualityControl: company.requireQualityControl, system: true }));
  }
  // La garantía original enlaza con la nueva reclamación.
  if (warranty) {
    const os = await t.get(doc(ctx.db, 'tickets', warranty.id)).catch(() => null);
    if (os?.exists()) {
      const orig = docToTicket(os);
      orig.childTickets = [...(orig.childTickets ?? []), { id: tk.id, number: tk.number, status: tk.status }];
      if (orig.warranty) orig.warranty = { ...orig.warranty, claims: (orig.warranty.claims ?? 0) + 1 };
      saveTicket(t, ctx, orig, { touch: false });
    }
  }
  saveTicket(t, ctx, tk);
  // Documento público de seguimiento: datos fijos que no cambian con el ticket.
  t.set(ref(ctx, 'tracking', tk.trackingId), { trackingCode, createdAt: now, pendingQuotes: {}, quotes: {} }, { merge: true });
  return { ticket: tk, events };
}

/** Avisos tras el alta (en el mismo lote que el resto de efectos). */
export async function afterCreate(w: Writer, ctx: Ctx, user: Profile, tk: TicketDoc, notify: boolean) {
  if (notify) await notifyTicketClient(w, ctx, 'TICKET_ABIERTO', tk);
  if (tk.assignedTechId && tk.assignedTechId !== user.id) {
    notifyUsers(w, ctx, [tk.assignedTechId], 'Nuevo trabajo asignado', `${tk.number} · ${tk.device.brand} ${tk.device.model}`, `/tickets/${tk.id}`);
  }
}

export async function notifyTicketClient(w: Writer, ctx: Ctx, event: NotificationEvent, tk: TicketDoc, extra?: Record<string, string>, quote?: { id: string; number: string; total: number; validUntil: string }) {
  await notifyClient(w, ctx, event, {
    client: { ...tk.client, preferredChannel: tk.client.preferredChannel },
    ticket: { ...tk, device: tk.device },
    quote: quote ?? null,
    extra,
    portalUserIds: await portalUserIds(ctx, tk.clientId).catch(() => []),
  });
}

/** Cambio de estado completo: transacción + avisos al cliente y al personal. */
export async function changeStatus(
  ctx: Ctx,
  user: Profile,
  id: string,
  to: TicketStatus,
  opts: { comment?: string | null; via?: 'delivery' | 'qc'; system?: boolean; notify?: boolean; extra?: Partial<TicketDoc>; before?: (t: Tx, tk: TicketDoc) => void | Promise<void> } = {},
) {
  const company = await getCompany(ctx);
  const { ticket, events } = await transact(ctx, async (t) => {
    const tk = await loadTicket(ctx, user, id, t);
    await opts.before?.(t, tk);
    const events = applyTransition(t, ctx, tk, to, actor(user), { ...opts, requireQualityControl: company.requireQualityControl });
    saveTicket(t, ctx, tk);
    return { ticket: tk, events };
  });
  await batched(ctx, async (w) => {
    if (opts.notify ?? true) for (const e of events) await notifyTicketClient(w, ctx, e, ticket);
    await staffAfterTransition(w, ctx, ticket, user.id);
  });
  return ticket;
}

// ───────────────────────── Ficha ─────────────────────────

export async function ticketDetail(ctx: Ctx, user: Profile, id: string) {
  const t = await loadTicket(ctx, user, id);
  const [acts, msgs, company] = await Promise.all([
    getDocs(query(collection(ctx.db, 'tickets', t.id, 'activities'), orderBy('createdAt', 'desc'))),
    getDocs(query(collection(ctx.db, 'tracking', t.trackingId, 'messages'), orderBy('createdAt', 'asc'))),
    getCompany(ctx),
  ]);
  const minutes = t.timeEntries.reduce((s, e) => s + (e.endedAt ? e.minutes : Math.round((Date.now() - new Date(e.startedAt).getTime()) / 60000)), 0);
  const messages = msgs.docs.map((m) => plain({ id: m.id, ...(m.data() as Record<string, unknown>) }) as { id: string; fromClient: boolean; readAt: string | null });
  return {
    ...t,
    activities: acts.docs.map((a) => plain({ id: a.id, ...a.data() })),
    tests: sortBy(t.tests, (x) => x.createdAt, 'desc'),
    timeEntries: sortBy(t.timeEntries, (x) => x.startedAt, 'desc'),
    attachments: sortBy(t.attachments, (x) => x.createdAt, 'desc'),
    quotes: sortBy(t.quotes, (x) => x.issueDate, 'desc'),
    messages,
    canViewAccessCode: t.hasAccessCode && (can(user, 'tickets.accessCode.manage') || (can(user, 'tickets.accessCode.view') && (user.role !== 'TECNICO' || t.assignedTechId === user.id))),
    overdue: isOverdue(t),
    allowedTransitions: allowedTransitions(t, user, { requireQualityControl: company.requireQualityControl }),
    requireQualityControl: company.requireQualityControl,
    totals: { minutes, materialsPrice: t.materials.reduce((s, m) => s + m.unitPrice * m.quantity, 0) },
    unreadClientMessages: messages.filter((m) => m.fromClient && !m.readAt).length,
  };
}

const updateSchema = z
  .object({
    incidentType: z.enum(IncidentTypeValues),
    priority: z.enum(TicketPriorityValues),
    problemDescription: reqStr(5000),
    initialDiagnosis: optStr(5000),
    accessoriesReceived: optStr(1000),
    conservationState: optStr(1000),
    internalNotes: optStr(5000),
    publicNotes: optStr(5000),
    estimatedDate: optDate,
    authorizedAmount: z.coerce.number().min(0).max(100000).nullable(),
    dataBackupRequested: z.boolean(),
    departmentId: optStr(40),
    branchId: optStr(40),
    notifyDelay: z.boolean(),
    delayReason: optStr(1000),
  })
  .partial();
const TECH_FIELDS = new Set(['initialDiagnosis', 'internalNotes', 'publicNotes', 'estimatedDate', 'notifyDelay', 'delayReason']);

const ATTACH_KINDS = ['FOTO_RECEPCION', 'FOTO_SALIDA', 'FOTO_TECNICA', 'DOCUMENTO'] as const;
const ATTACH_LABELS = { FOTO_RECEPCION: 'fotos de recepción', FOTO_SALIDA: 'fotos de salida', FOTO_TECNICA: 'fotos técnicas', DOCUMENTO: 'documentos' };

/** Guarda la firma y la enlaza al ticket. */
async function saveSignature(ctx: Ctx, tk: { id: string; clientId: string }, dataUrl: string, kind: 'FIRMA_RECEPCION' | 'FIRMA_ENTREGA') {
  const blob = dataUrlToBlob(dataUrl);
  const prepared = await prepareFile(blob, `firma.${blob.type === 'image/png' ? 'png' : 'jpg'}`, { kind, imagesOnly: true });
  return attachmentOf(await storeFile(ctx, prepared, { kind, ticketId: tk.id, clientId: tk.clientId }));
}

export function registerTickets(r: Router) {
  r.get('/tickets', { perms: ['tickets.view'] }, async ({ ctx, user, query: qs }) => {
    const q = parse(listSchema, qs);
    let rows = filterTickets(await ticketIndex(ctx).all(), user, q);
    const dir = q.dir;
    const sorters: Record<string, (t: TicketSummary) => string | number | null> = {
      number: (t) => t.number,
      receivedAt: (t) => t.receivedAt,
      estimatedDate: (t) => t.estimatedDate,
      priority: (t) => PRIORITY_ORDER[t.priority] ?? 0,
      status: (t) => t.status,
      updatedAt: (t) => t.updatedAt,
    };
    rows = sortBy(rows, sorters[q.sort ?? ''] ?? sorters.receivedAt!, sorters[q.sort ?? ''] ? dir : 'desc');
    if (q.export) {
      return exportRows(q.export, 'tickets', [
        { header: 'Ticket', value: (t) => t.number },
        { header: 'Entrada', value: (t) => new Date(t.receivedAt) },
        { header: 'Estado', value: (t) => TICKET_STATUS_LABELS[t.status], width: 24 },
        { header: 'Prioridad', value: (t) => PRIORITY_LABELS[t.priority] },
        { header: 'Tipo', value: (t) => INCIDENT_LABELS[t.incidentType], width: 22 },
        { header: 'Cliente', value: (t) => t.client.name, width: 30 },
        { header: 'Teléfono', value: (t) => t.client.phone },
        { header: 'Equipo', value: (t) => `${t.device.category.name} ${t.device.brand} ${t.device.model}`, width: 30 },
        { header: 'Nº serie', value: (t) => t.device.serialNumber },
        { header: 'Técnico', value: (t) => t.assignedTech?.name },
        { header: 'Fecha estimada', value: (t) => (t.estimatedDate ? new Date(t.estimatedDate) : null) },
        { header: 'Entrega', value: (t) => (t.deliveredAt ? new Date(t.deliveredAt) : null) },
        { header: 'Avería', value: (t) => t.problemDescription, width: 50 },
      ], rows);
    }
    const page = paged(rows, q);
    return { ...page, items: page.items.map(listRow) };
  });

  /** Tablero de seguimiento: tickets abiertos agrupados por estado. */
  r.get('/tickets/board', { perms: ['tickets.view'] }, async ({ ctx, user, query: qs }) => {
    const q = parse(z.object({ techId: z.string().optional(), branchId: z.string().optional(), q: z.string().optional() }), qs);
    const base = parse(listSchema, {});
    const items = filterTickets(await ticketIndex(ctx).all(), user, { ...base, ...q, open: 'true' }).sort(
      (a, b) => (PRIORITY_ORDER[b.priority] ?? 0) - (PRIORITY_ORDER[a.priority] ?? 0) || a.receivedAt.localeCompare(b.receivedAt),
    );
    return OPEN_STATUSES.map((status) => ({ status, label: TICKET_STATUS_LABELS[status], items: items.filter((t) => t.status === status).map(listRow) }));
  });

  /** Resolución de número de ticket (lectura de QR / etiquetas). */
  r.get('/tickets/by-number/:number', { perms: ['tickets.view'] }, async ({ ctx, user, params }) => {
    const n = params.number!.toUpperCase();
    const t = (await ticketIndex(ctx).all()).find((x) => x.number === n);
    if (!t) throw notFound('Ticket');
    if (!inScope(user)(t)) throw forbidden('Este ticket está asignado a otro técnico');
    return { id: t.id };
  });

  r.post('/tickets', { perms: ['tickets.create'] }, async ({ ctx, user, body }) => {
    const data = parse(createSchema, body);
    const pre = await prepareTicket(ctx, data);
    // La firma se guarda antes (es un archivo aparte); si el alta falla queda huérfana y se puede borrar sin riesgo.
    const signature = data.receptionSignature ? await saveSignature(ctx, { id: 'pendiente', clientId: data.clientId }, data.receptionSignature, 'FIRMA_RECEPCION') : null;
    const { ticket } = await transact(ctx, (t) => createTicketTx(t, ctx, user, data, pre, { signature }));
    if (signature) await batched(ctx, (w) => w.update(ref(ctx, 'files', signature.id), { ticketId: ticket.id }));
    await audit(ctx, { action: 'CREAR', entity: 'Ticket', entityId: ticket.id, summary: `${ticket.number} · ${pre.client.name}` });
    if (data.accessCode) await audit(ctx, { action: 'REGISTRAR_CODIGO_ACCESO', entity: 'Ticket', entityId: ticket.id });
    await batched(ctx, (w) => afterCreate(w, ctx, user, ticket, data.notifyClient));
    return ticket;
  });

  r.get('/tickets/:id', { perms: ['tickets.view'] }, ({ ctx, user, params }) => ticketDetail(ctx, user, params.id!));

  r.patch('/tickets/:id', { perms: ['tickets.update', 'tech.work'] }, async ({ ctx, user, params, body }) => {
    const data = parse(updateSchema, body);
    const { notifyDelay, delayReason, ...fields } = data;
    const catalog = await import('./shared').then((m) => m.getCatalog(ctx));
    const { before, ticket, delayed } = await transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      if (!can(user, 'tickets.update')) {
        assertCanWork(user, tk);
        const extra = Object.keys(data).filter((k) => !TECH_FIELDS.has(k));
        if (extra.length) throw forbidden(`No puede modificar: ${extra.join(', ')}`);
      }
      if (CLOSED_STATUSES.includes(tk.status) && user.role !== 'ADMIN') throw conflict('El ticket está cerrado');
      const before = { ...tk };
      for (const [k, v] of Object.entries(fields)) {
        if (v === undefined) continue;
        (tk as unknown as Record<string, unknown>)[k] = v instanceof Date ? v.toISOString() : v;
      }
      if (fields.branchId !== undefined) {
        const b = catalog.branches.find((x) => x.id === fields.branchId);
        tk.branch = b ? { id: b.id, name: b.name } : null;
      }
      if (fields.departmentId !== undefined) {
        const d = catalog.departments.find((x) => x.id === fields.departmentId);
        tk.department = d ? { id: d.id, name: d.name } : null;
      }
      const changes = diff(before as never, Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v instanceof Date ? v.toISOString() : v])));
      if (Object.keys(changes).length) logActivity(t, ctx, tk, 'NOTA', `Datos del ticket modificados: ${Object.keys(changes).join(', ')}`, { meta: changes });
      const delayed = !!fields.estimatedDate && !!before.estimatedDate && fields.estimatedDate.getTime() > new Date(before.estimatedDate).getTime() + 3600_000 && notifyDelay !== false;
      if (delayed) {
        logActivity(t, ctx, tk, 'NOTA', `Nueva fecha estimada: ${fields.estimatedDate!.toLocaleDateString('es-ES')}${delayReason ? ` · ${delayReason}` : ''}`, { isPublic: true });
        tk.overdueNotifiedAt = nowIso();
      }
      saveTicket(t, ctx, tk);
      return { before, ticket: tk, delayed, changes };
    });
    const changes = diff(before as never, fields as never);
    if (Object.keys(changes).length) await audit(ctx, { action: 'MODIFICAR', entity: 'Ticket', entityId: ticket.id, summary: ticket.number, changes });
    if (delayed) await batched(ctx, (w) => notifyTicketClient(w, ctx, 'REPARACION_RETRASADA', ticket, delayReason ? { observaciones: `Motivo: ${delayReason}` } : undefined));
    return ticket;
  });

  r.post('/tickets/:id/status', { perms: ['tickets.view'] }, async ({ ctx, user, params, body }) => {
    const data = parse(z.object({ status: z.enum(TicketStatusValues), comment: optStr(2000), notify: z.boolean().default(true) }), body);
    const before = await loadTicket(ctx, user, params.id!);
    const t = await changeStatus(ctx, user, before.id, data.status, { comment: data.comment, notify: data.notify });
    await audit(ctx, { action: 'CAMBIO_ESTADO', entity: 'Ticket', entityId: t.id, summary: `${t.number}: ${before.status} → ${data.status}` });
    return t;
  });

  r.post('/tickets/:id/assign', { perms: ['tickets.assign'] }, async ({ ctx, user, params, body }) => {
    const { techId, comment } = parse(z.object({ techId: z.string().nullable(), comment: optStr(1000) }), body);
    let tech: Profile | null = null;
    if (techId) {
      tech = (await getUsers(ctx)).find((u) => u.id === techId && u.active && ['TECNICO', 'RESPONSABLE_TECNICO'].includes(u.role)) ?? null;
      if (!tech) throw badRequest('Técnico no válido');
    }
    const techName = tech?.name ?? 'sin asignar';
    const ticket = await transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      if (CLOSED_STATUSES.includes(tk.status)) throw conflict('El ticket está cerrado');
      tk.assignedTechId = tech?.id ?? null;
      tk.assignedTech = tech ? { id: tech.id, name: tech.name, color: tech.color } : null;
      tk.acceptedAt = null;
      logActivity(t, ctx, tk, 'ASIGNACION', `Asignado a ${techName}${comment ? ` · ${comment}` : ''}`);
      if (tk.hasAccessCode) t.set(ref(ctx, 'secrets', tk.id), { assignedTechId: tk.assignedTechId }, { merge: true });
      saveTicket(t, ctx, tk);
      if (tech && tech.id !== user.id) notifyUsers(t, ctx, [tech.id], 'Nuevo trabajo asignado', `${tk.number}${comment ? ` · ${comment}` : ''}`, `/tickets/${tk.id}`);
      return tk;
    });
    await audit(ctx, { action: 'ASIGNAR', entity: 'Ticket', entityId: ticket.id, summary: `${ticket.number} → ${techName}` });
    return ticket;
  });

  /** El técnico acepta el trabajo: se lo asigna y, si procede, inicia el diagnóstico. */
  r.post('/tickets/:id/accept', { perms: ['tech.work'] }, async ({ ctx, user, params }) => {
    const first = await loadTicket(ctx, user, params.id!);
    if (first.assignedTechId && first.assignedTechId !== user.id) throw forbidden('El ticket está asignado a otro técnico');
    if (CLOSED_STATUSES.includes(first.status)) throw conflict('El ticket está cerrado');
    const accept = (t: Tx, tk: TicketDoc) => {
      if (tk.assignedTechId && tk.assignedTechId !== user.id) throw forbidden('El ticket está asignado a otro técnico');
      tk.assignedTechId = user.id;
      tk.assignedTech = { id: user.id, name: user.name, color: user.color };
      tk.acceptedAt = nowIso();
      logActivity(t, ctx, tk, 'ASIGNACION', `Trabajo aceptado por ${user.name}`);
      if (tk.hasAccessCode) t.set(ref(ctx, 'secrets', tk.id), { assignedTechId: user.id }, { merge: true });
    };
    let ticket: TicketDoc;
    if (first.status === 'RECIBIDO' || first.status === 'PENDIENTE_DIAGNOSTICO') {
      ticket = await changeStatus(ctx, user, first.id, 'EN_DIAGNOSTICO', { before: accept });
    } else {
      ticket = await transact(ctx, async (t) => {
        const tk = await loadTicket(ctx, user, first.id, t);
        accept(t, tk);
        saveTicket(t, ctx, tk);
        return tk;
      });
    }
    await audit(ctx, { action: 'ACEPTAR_TRABAJO', entity: 'Ticket', entityId: ticket.id, summary: ticket.number });
    return ticket;
  });

  r.post('/tickets/:id/qc', { perms: ['tickets.qc'] }, async ({ ctx, user, params, body }) => {
    const data = parse(z.object({ approved: z.boolean(), notes: optStr(2000) }), body);
    const cur = await loadTicket(ctx, user, params.id!);
    if (cur.status !== 'REPARADO') throw conflict('El control de calidad se realiza sobre tickets en estado "Reparado"');
    if (!data.approved && !data.notes) throw badRequest('Indique el motivo del rechazo');
    const ticket = await changeStatus(ctx, user, cur.id, data.approved ? 'PENDIENTE_RECOGIDA' : 'EN_REPARACION', {
      comment: data.notes ?? 'Control de calidad superado',
      via: 'qc',
      before: (t, tk) => {
        logActivity(t, ctx, tk, 'CONTROL_CALIDAD', data.approved ? `Control de calidad superado${data.notes ? `: ${data.notes}` : ''}` : `Control de calidad no superado: ${data.notes}`);
      },
    });
    await audit(ctx, { action: data.approved ? 'QC_APROBADO' : 'QC_RECHAZADO', entity: 'Ticket', entityId: ticket.id, summary: ticket.number });
    return ticket;
  });

  r.post('/tickets/:id/deliver', { perms: ['tickets.deliver'] }, async ({ ctx, user, params, body }) => {
    const data = parse(
      z.object({
        deliveredToName: reqStr(150, 'Indique quién recoge el equipo'),
        deliveredToDocument: optStr(30),
        deliveryNotes: optStr(2000),
        signature: optStr(3_000_000),
        createWarranty: z.boolean().default(true),
        warrantyDays: z.coerce.number().int().min(0).max(3650).optional(),
        notify: z.boolean().default(true),
      }),
      body,
    );
    const cur = await loadTicket(ctx, user, params.id!);
    if (!['PENDIENTE_RECOGIDA', 'NO_REPARABLE', 'CANCELADO'].includes(cur.status)) {
      throw conflict('Solo pueden entregarse equipos pendientes de recogida, no reparables o cancelados');
    }
    const company = await getCompany(ctx);
    const signature = data.signature ? await saveSignature(ctx, cur, data.signature, 'FIRMA_ENTREGA') : null;
    const ticket = await changeStatus(ctx, user, cur.id, 'ENTREGADO', {
      via: 'delivery',
      comment: data.deliveryNotes,
      notify: data.notify,
      extra: {
        deliveredById: user.id,
        deliveredBy: { id: user.id, name: user.name },
        deliveredToName: data.deliveredToName,
        deliveredToDocument: data.deliveredToDocument ?? null,
        deliveryNotes: data.deliveryNotes ?? null,
      },
      before: (t, tk) => {
        if (signature) tk.attachments = [...tk.attachments, signature];
        logActivity(t, ctx, tk, 'ENTREGA', `Equipo entregado a ${data.deliveredToName}${signature ? ' (firma registrada)' : ''}`, { isPublic: true });
        const days = data.warrantyDays ?? company.warrantyDays;
        if (tk.outcome === 'REPARADO' && data.createWarranty && days > 0 && !tk.isWarranty) {
          const start = new Date();
          tk.warranty = {
            id: tk.id,
            ticketId: tk.id,
            deviceId: tk.deviceId,
            clientId: tk.clientId,
            startDate: start.toISOString(),
            endDate: new Date(start.getTime() + days * DAY).toISOString(),
            terms: `Garantía de ${days} días sobre la avería reparada y las piezas sustituidas. No cubre daños por mal uso, golpes, líquidos o manipulación por terceros.`,
            status: 'ACTIVA',
            voidReason: null,
            createdAt: start.toISOString(),
            claims: 0,
          };
          logActivity(t, ctx, tk, 'GARANTIA', `Garantía de reparación generada (${days} días)`, { isPublic: true });
        }
        if (company.accessCodeRetentionDays === 0 && tk.hasAccessCode) {
          tk.hasAccessCode = false;
          tk.accessCodeRemovedAt = nowIso();
          t.delete(ref(ctx, 'secrets', tk.id));
          logActivity(t, ctx, tk, 'SISTEMA', 'Código de acceso eliminado tras la entrega (RGPD)');
        }
      },
    });
    await audit(ctx, { action: 'ENTREGAR', entity: 'Ticket', entityId: ticket.id, summary: `${ticket.number} → ${data.deliveredToName}` });
    return { ticket };
  });

  r.post('/tickets/:id/notes', { perms: ['tickets.update', 'tech.work'] }, async ({ ctx, user, params, body }) => {
    const data = parse(z.object({ content: reqStr(5000), isPublic: z.boolean().default(false) }), body);
    const tk = await loadTicket(ctx, user, params.id!);
    return batched(ctx, (w) => {
      const a = logActivity(w, ctx, tk, 'NOTA', data.content, { isPublic: data.isPublic });
      if (data.isPublic) w.set(ref(ctx, 'tracking', tk.trackingId), { updatedAt: nowIso() }, { merge: true });
      return a;
    });
  });

  r.post('/tickets/:id/attachments', { perms: ['tickets.update', 'tech.work'] }, async ({ ctx, user, params, body }) => {
    const { files, fields } = body as { files: File[]; fields: Record<string, string> };
    const data = parse(z.object({ kind: z.enum(ATTACH_KINDS), caption: optStr(250), isPublic: z.enum(['true', 'false']).default('false') }), fields);
    const cur = await loadTicket(ctx, user, params.id!);
    if (!can(user, 'tickets.update')) assertCanWork(user, cur);
    if (!files?.length) throw badRequest('No se ha recibido ningún archivo');
    const saved: ReturnType<typeof attachmentOf>[] = [];
    for (const f of files) {
      const prepared = await prepareFile(f, f.name, { kind: data.kind, imagesOnly: data.kind !== 'DOCUMENTO' });
      saved.push(attachmentOf(await storeFile(ctx, prepared, { kind: data.kind, ticketId: cur.id, clientId: cur.clientId, caption: data.caption, isPublic: data.isPublic === 'true' })));
    }
    await transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, cur.id, t);
      tk.attachments = [...tk.attachments, ...saved];
      logActivity(t, ctx, tk, 'FOTO', `${saved.length} ${ATTACH_LABELS[data.kind]} añadid${saved.length === 1 ? 'o' : 'os'}`, { isPublic: data.isPublic === 'true' });
      saveTicket(t, ctx, tk);
    });
    return saved;
  });

  r.post('/tickets/:id/reception-signature', { perms: ['tickets.create', 'tickets.update'] }, async ({ ctx, user, params, body }) => {
    const { signature } = parse(z.object({ signature: z.string().min(50).max(3_000_000) }), body);
    const cur = await loadTicket(ctx, user, params.id!);
    const att = await saveSignature(ctx, cur, signature, 'FIRMA_RECEPCION');
    await transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, cur.id, t);
      tk.attachments = [...tk.attachments, att];
      logActivity(t, ctx, tk, 'SISTEMA', 'Firma de conformidad del resguardo registrada');
      saveTicket(t, ctx, tk);
    });
    return att;
  });

  // ── Código de acceso (dato especialmente protegido: solo lo leen el técnico asignado y responsables) ──

  r.get('/tickets/:id/access-code', { perms: ['tickets.accessCode.view', 'tickets.accessCode.manage'] }, async ({ ctx, user, params }) => {
    const tk = await loadTicket(ctx, user, params.id!);
    if (!can(user, 'tickets.accessCode.manage') && tk.assignedTechId !== user.id) throw forbidden('Solo el técnico asignado puede consultar el código de acceso');
    const s = await getDoc(doc(ctx.db, 'secrets', tk.id));
    if (!tk.hasAccessCode || !s.exists()) throw notFound('Código de acceso');
    await audit(ctx, { action: 'VER_CODIGO_ACCESO', entity: 'Ticket', entityId: tk.id, summary: tk.number });
    await batched(ctx, (w) => logActivity(w, ctx, tk, 'SISTEMA', 'Consulta del código de acceso del equipo'));
    return { type: s.data().type, code: s.data().code };
  });

  r.put('/tickets/:id/access-code', { perms: ['tickets.accessCode.manage'] }, async ({ ctx, user, params, body }) => {
    const data = parse(z.object({ type: z.enum(ACCESS_TYPES), code: reqStr(200) }), body);
    const tk = await transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      if (CLOSED_STATUSES.includes(tk.status)) throw conflict('El ticket está cerrado');
      tk.accessCodeType = data.type;
      tk.hasAccessCode = true;
      tk.accessCodeRemovedAt = null;
      t.set(ref(ctx, 'secrets', tk.id), { ticketId: tk.id, type: data.type, code: data.code, assignedTechId: tk.assignedTechId, createdAt: nowIso() });
      saveTicket(t, ctx, tk);
      return tk;
    });
    await audit(ctx, { action: 'REGISTRAR_CODIGO_ACCESO', entity: 'Ticket', entityId: tk.id, summary: tk.number });
  });

  r.delete('/tickets/:id/access-code', { perms: ['tickets.accessCode.manage', 'tech.work'] }, async ({ ctx, user, params }) => {
    const tk = await transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      if (!can(user, 'tickets.accessCode.manage')) assertCanWork(user, tk);
      tk.hasAccessCode = false;
      tk.accessCodeRemovedAt = nowIso();
      t.delete(ref(ctx, 'secrets', tk.id));
      logActivity(t, ctx, tk, 'SISTEMA', 'Código de acceso eliminado');
      saveTicket(t, ctx, tk);
      return tk;
    });
    await audit(ctx, { action: 'ELIMINAR_CODIGO_ACCESO', entity: 'Ticket', entityId: tk.id, summary: tk.number });
  });

  // ── Mensajes con el cliente ──

  r.post('/tickets/:id/messages', { perms: ['tickets.update', 'tech.work'] }, async ({ ctx, user, params, body }) => {
    const data = parse(z.object({ body: reqStr(5000), notify: z.boolean().default(true) }), body);
    const tk = await loadTicket(ctx, user, params.id!);
    const unread = await getDocs(query(collection(ctx.db, 'tracking', tk.trackingId, 'messages'), where('readAt', '==', null)));
    const r0 = doc(collection(ctx.db, 'tracking', tk.trackingId, 'messages'));
    const msg = { fromClient: false, body: data.body, author: { id: user.id, name: user.name }, readAt: null, createdAt: nowIso() };
    await batched(ctx, async (w) => {
      w.set(r0, msg);
      for (const m of unread.docs) if (m.data().fromClient) w.update(m.ref, { readAt: nowIso() });
      logActivity(w, ctx, tk, 'MENSAJE', 'Mensaje enviado al cliente');
      w.update(ref(ctx, 'tickets', tk.id), { unreadClientMessages: 0 });
      ticketIndex(ctx).put(w, tk.indexKey, tk.id, { ...(await import('./tickets-core')).summarize(tk), unreadClientMessages: 0 });
      if (data.notify) await notifyTicketClient(w, ctx, 'MENSAJE_SAT', tk, { mensaje: data.body });
    });
    return { id: r0.id, ...msg };
  });

  r.post('/tickets/:id/messages/read', { perms: ['tickets.view'] }, async ({ ctx, user, params }) => {
    const tk = await loadTicket(ctx, user, params.id!);
    const unread = await getDocs(query(collection(ctx.db, 'tracking', tk.trackingId, 'messages'), where('readAt', '==', null)));
    const pending = unread.docs.filter((m) => m.data().fromClient);
    if (!pending.length && !tk.unreadClientMessages) return { ok: true };
    const { summarize } = await import('./tickets-core');
    await batched(ctx, (w) => {
      for (const m of pending) w.update(m.ref, { readAt: nowIso() });
      if (can(user, 'tickets.update', 'tech.work')) {
        w.update(ref(ctx, 'tickets', tk.id), { unreadClientMessages: 0 });
        ticketIndex(ctx).put(w, tk.indexKey, tk.id, { ...summarize(tk), unreadClientMessages: 0 });
      }
    });
    return { ok: true };
  });

  // ── Documentos ──

  const pdfRoute = (path: string, render: (ctx: Ctx, t: Awaited<ReturnType<typeof ticketDetail>>, q: Record<string, string>) => Promise<{ blob: Blob; filename: string }>) =>
    r.get(`/tickets/:id/${path}`, { perms: ['tickets.view'] }, async ({ ctx, user, params, query: qs }) => {
      const t = await ticketDetail(ctx, user, params.id!);
      const { blob, filename } = await render(ctx, t, qs);
      return new FileResult(blob, filename);
    });
  pdfRoute('receipt.pdf', async (ctx, t) => (await import('./pdf/ticket-docs')).renderReceiptPdf(ctx, t));
  pdfRoute('label.pdf', async (ctx, t, q) => (await import('./pdf/ticket-docs')).renderTicketLabelPdf(ctx, t, Math.min(10, Math.max(1, Number(q.copies) || 1))));
  pdfRoute('delivery.pdf', async (ctx, t) => (await import('./pdf/ticket-docs')).renderDeliveryPdf(ctx, t));
  pdfRoute('report.pdf', async (ctx, t) => (await import('./pdf/ticket-docs')).renderTechReportPdf(ctx, t));
}

export type TicketDetailResult = Awaited<ReturnType<typeof ticketDetail>>;
export { WORKSHOP_STATUSES, assertVisible };
export type { ClientDoc, DeviceDoc };
