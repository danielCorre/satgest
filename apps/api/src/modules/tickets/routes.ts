import { Router } from 'express';
import { z } from 'zod';
import { audit, diff } from '../../lib/audit.js';
import { getCompany } from '../../lib/company.js';
import { decrypt, encrypt, randomCode } from '../../lib/crypto.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { sendExport, sendPdf } from '../../lib/export.js';
import { saveDataUrl, saveFile, upload } from '../../lib/files.js';
import { body, csvEnum, optDate, optStr, pageArgs, paged, paginationSchema, param, query, reqStr } from '../../lib/http.js';
import { INCIDENT_LABELS, PRIORITY_LABELS, TICKET_STATUS_LABELS } from '../../lib/labels.js';
import { nextTicketNumber } from '../../lib/numbering.js';
import { renderDeliveryPdf, renderReceiptPdf, renderTechReportPdf, renderTicketLabelPdf } from '../../lib/pdf/ticket-docs.js';
import { prisma } from '../../lib/prisma.js';
import { can, requirePermission } from '../../middleware/auth.js';
import { notifyClient, notifyUsers } from '../notifications/service.js';
import { getTicketForUser, assertCanWork, changeStatus, logActivity, ticketScope, afterTransition } from './service.js';
import { allowedTransitions, applyTransition, CLOSED_STATUSES, OPEN_STATUSES, WORKSHOP_STATUSES } from './status-machine.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { IncidentType, TicketPriority, TicketStatus } from '../../generated/prisma/enums.js';

export const ticketsRouter = Router();

const STATUSES = Object.values(TicketStatus) as [TicketStatus, ...TicketStatus[]];
const PRIORITIES = Object.values(TicketPriority) as [TicketPriority, ...TicketPriority[]];
const INCIDENTS = Object.values(IncidentType) as [IncidentType, ...IncidentType[]];

// ───────────────────────── Listado ─────────────────────────

const listSchema = paginationSchema.extend({
  status: csvEnum(STATUSES),
  priority: csvEnum(PRIORITIES),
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
  export: z.enum(['csv', 'xlsx']).optional(),
});

function buildWhere(req: Parameters<typeof ticketScope>[0], q: z.infer<typeof listSchema>): Prisma.TicketWhereInput {
  const and: Prisma.TicketWhereInput[] = [ticketScope(req)];
  if (q.status?.length) and.push({ status: { in: q.status } });
  if (q.open === 'true') and.push({ status: { in: OPEN_STATUSES } });
  if (q.open === 'false') and.push({ status: { in: CLOSED_STATUSES } });
  if (q.priority?.length) and.push({ priority: { in: q.priority } });
  if (q.techId === 'none') and.push({ assignedTechId: null });
  else if (q.techId === 'me') and.push({ assignedTechId: req.auth!.user.id });
  else if (q.techId) and.push({ assignedTechId: q.techId });
  if (q.branchId) and.push({ branchId: q.branchId });
  if (q.departmentId) and.push({ departmentId: q.departmentId });
  if (q.clientId) and.push({ clientId: q.clientId });
  if (q.deviceId) and.push({ deviceId: q.deviceId });
  if (q.categoryId) and.push({ device: { categoryId: q.categoryId } });
  if (q.from || q.to) and.push({ receivedAt: { gte: q.from, lte: q.to ? new Date(q.to.getTime() + 86_399_999) : undefined } });
  if (q.overdue) and.push({ estimatedDate: { lt: new Date() }, status: { in: WORKSHOP_STATUSES } });
  if (q.warranty) and.push({ isWarranty: q.warranty === 'true' });
  if (q.pendingAcceptance) and.push({ assignedTechId: req.auth!.user.id, acceptedAt: null, status: { in: OPEN_STATUSES } });
  if (q.q) {
    const t = q.q.trim();
    const digits = t.replace(/\D/g, '');
    and.push({
      OR: [
        { number: { contains: t, mode: 'insensitive' } },
        { problemDescription: { contains: t, mode: 'insensitive' } },
        { client: { name: { contains: t, mode: 'insensitive' } } },
        { client: { taxId: { contains: t, mode: 'insensitive' } } },
        ...(digits.length >= 4 ? [{ client: { phone: { contains: digits } } }] : []),
        { device: { serialNumber: { contains: t, mode: 'insensitive' } } },
        { device: { brand: { contains: t, mode: 'insensitive' } } },
        { device: { model: { contains: t, mode: 'insensitive' } } },
      ],
    });
  }
  return { AND: and };
}

const listInclude = {
  client: { select: { id: true, name: true, code: true, phone: true } },
  device: { select: { id: true, brand: true, model: true, serialNumber: true, category: { select: { name: true } } } },
  assignedTech: { select: { id: true, name: true, color: true } },
  branch: { select: { id: true, name: true } },
} satisfies Prisma.TicketInclude;

ticketsRouter.get('/', requirePermission('tickets.view'), async (req, res) => {
  const q = query(req, listSchema);
  const where = buildWhere(req, q);
  const sortable: Record<string, Prisma.TicketOrderByWithRelationInput> = {
    number: { number: q.dir },
    receivedAt: { receivedAt: q.dir },
    estimatedDate: { estimatedDate: { sort: q.dir, nulls: 'last' } },
    priority: { priority: q.dir },
    status: { status: q.dir },
    updatedAt: { updatedAt: q.dir },
  };
  const orderBy = sortable[q.sort ?? ''] ?? { receivedAt: 'desc' };

  if (q.export) {
    const rows = await prisma.ticket.findMany({ where, orderBy, include: listInclude, take: 50_000 });
    return sendExport(res, q.export, 'tickets', [
      { header: 'Ticket', value: (t) => t.number },
      { header: 'Entrada', value: (t) => t.receivedAt },
      { header: 'Estado', value: (t) => TICKET_STATUS_LABELS[t.status], width: 24 },
      { header: 'Prioridad', value: (t) => PRIORITY_LABELS[t.priority] },
      { header: 'Tipo', value: (t) => INCIDENT_LABELS[t.incidentType], width: 22 },
      { header: 'Cliente', value: (t) => t.client.name, width: 30 },
      { header: 'Teléfono', value: (t) => t.client.phone },
      { header: 'Equipo', value: (t) => `${t.device.category.name} ${t.device.brand} ${t.device.model}`, width: 30 },
      { header: 'Nº serie', value: (t) => t.device.serialNumber },
      { header: 'Técnico', value: (t) => t.assignedTech?.name },
      { header: 'Fecha estimada', value: (t) => t.estimatedDate },
      { header: 'Entrega', value: (t) => t.deliveredAt },
      { header: 'Avería', value: (t) => t.problemDescription, width: 50 },
    ], rows);
  }

  const [items, total] = await Promise.all([
    prisma.ticket.findMany({ where, orderBy, include: listInclude, ...pageArgs(q) }),
    prisma.ticket.count({ where }),
  ]);
  const now = Date.now();
  res.json(
    paged(
      items.map(({ accessCodeEnc, trackingCode, ...t }) => ({
        ...t,
        overdue: !!t.estimatedDate && t.estimatedDate.getTime() < now && WORKSHOP_STATUSES.includes(t.status),
      })),
      total,
      q,
    ),
  );
});

/** Tablero de seguimiento: tickets abiertos agrupados por estado. */
ticketsRouter.get('/board', requirePermission('tickets.view'), async (req, res) => {
  const q = query(req, z.object({ techId: z.string().optional(), branchId: z.string().optional(), q: z.string().optional() }));
  const where = buildWhere(req, { ...listSchema.parse({}), techId: q.techId, branchId: q.branchId, q: q.q, open: 'true' });
  const items = await prisma.ticket.findMany({
    where,
    include: listInclude,
    orderBy: [{ priority: 'desc' }, { receivedAt: 'asc' }],
    take: 1000,
  });
  const now = Date.now();
  const columns = OPEN_STATUSES.map((status) => ({
    status,
    label: TICKET_STATUS_LABELS[status],
    items: items
      .filter((t) => t.status === status)
      .map(({ accessCodeEnc, trackingCode, ...t }) => ({
        ...t,
        overdue: !!t.estimatedDate && t.estimatedDate.getTime() < now && WORKSHOP_STATUSES.includes(t.status),
      })),
  }));
  res.json(columns);
});

/** Resolución de número de ticket (lectura de QR / etiquetas). */
ticketsRouter.get('/by-number/:number', requirePermission('tickets.view'), async (req, res) => {
  const t = await prisma.ticket.findFirst({ where: { AND: [{ number: param(req, 'number').toUpperCase() }, ticketScope(req)] }, select: { id: true } });
  if (!t) throw notFound('Ticket');
  res.json(t);
});

// ───────────────────────── Alta ─────────────────────────

const createSchema = z.object({
  clientId: reqStr(40, 'Seleccione el cliente'),
  deviceId: reqStr(40, 'Seleccione el equipo'),
  incidentType: z.enum(INCIDENTS).default('HARDWARE'),
  priority: z.enum(PRIORITIES).default('NORMAL'),
  problemDescription: reqStr(5000, 'Describa el problema'),
  initialDiagnosis: optStr(5000),
  accessoriesReceived: optStr(1000),
  conservationState: optStr(1000),
  accessCodeType: z.enum(['PIN', 'CONTRASENA', 'PATRON', 'OTRO']).nullable().optional(),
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

ticketsRouter.post('/', requirePermission('tickets.create'), async (req, res) => {
  const data = body(req, createSchema);
  const user = req.auth!.user;
  const company = await getCompany();

  const device = await prisma.device.findUnique({ where: { id: data.deviceId } });
  if (!device || device.clientId !== data.clientId) throw badRequest('El equipo no pertenece al cliente seleccionado');
  const client = await prisma.client.findUnique({ where: { id: data.clientId } });
  if (!client || client.anonymizedAt) throw badRequest('Cliente no válido');
  if (data.accessCode && !data.accessCodeType) data.accessCodeType = 'CONTRASENA';

  let warranty = null;
  if (data.warrantyClaimId) {
    warranty = await prisma.warranty.findUnique({ where: { id: data.warrantyClaimId } });
    if (!warranty || warranty.deviceId !== device.id) throw badRequest('La garantía no corresponde a este equipo');
    if (warranty.status !== 'ACTIVA' || warranty.endDate < new Date()) throw badRequest('La garantía no está vigente');
  }
  if (data.assignedTechId) {
    const tech = await prisma.user.findFirst({ where: { id: data.assignedTechId, active: true, role: { in: ['TECNICO', 'RESPONSABLE_TECNICO'] } } });
    if (!tech) throw badRequest('Técnico no válido');
  }

  const estimatedDate = data.estimatedDate ?? new Date(Date.now() + company.defaultRepairDays * 86_400_000);

  const ticket = await prisma.$transaction(async (tx) => {
    const t = await tx.ticket.create({
      data: {
        number: await nextTicketNumber(tx),
        clientId: data.clientId,
        deviceId: data.deviceId,
        branchId: data.branchId ?? user.branchId,
        departmentId: data.departmentId ?? null,
        assignedTechId: data.assignedTechId ?? null,
        createdById: user.id,
        incidentType: warranty ? 'GARANTIA' : data.incidentType,
        priority: data.priority,
        problemDescription: data.problemDescription,
        initialDiagnosis: data.initialDiagnosis,
        // Si recepción no los indica, se toman los registrados en la ficha del equipo.
        accessoriesReceived: data.accessoriesReceived ?? device.accessories,
        conservationState: data.conservationState ?? device.physicalCondition,
        accessCodeType: data.accessCode ? data.accessCodeType : null,
        accessCodeEnc: data.accessCode ? encrypt(data.accessCode) : null,
        internalNotes: data.internalNotes,
        publicNotes: data.publicNotes,
        estimatedDate,
        authorizedAmount: data.authorizedAmount ?? null,
        dataBackupRequested: data.dataBackupRequested,
        trackingCode: randomCode(8),
        isWarranty: !!warranty,
        warrantyClaimId: warranty?.id ?? null,
        parentTicketId: warranty?.ticketId ?? null,
      },
    });
    await tx.ticketStatusHistory.create({ data: { ticketId: t.id, fromStatus: null, toStatus: 'RECIBIDO', userId: user.id, comment: 'Alta del ticket' } });
    await logActivity(tx, t.id, user.id, 'SISTEMA', `Equipo recibido en el servicio técnico${warranty ? ' (reclamación de garantía)' : ''}`, { isPublic: true });
    if (data.assignedTechId) await logActivity(tx, t.id, user.id, 'ASIGNACION', 'Técnico asignado en la recepción');
    if (data.receptionSignature) await saveDataUrl(data.receptionSignature, { kind: 'FIRMA_RECEPCION', ticketId: t.id, uploadedById: user.id }, tx);
    if (data.queueForDiagnosis) {
      const r = await applyTransition(tx, t, 'PENDIENTE_DIAGNOSTICO', user, { requireQualityControl: company.requireQualityControl, system: true });
      return r.ticket;
    }
    return t;
  });

  await audit(req, { action: 'CREAR', entity: 'Ticket', entityId: ticket.id, summary: `${ticket.number} · ${client.name}` });
  if (data.accessCode) await audit(req, { action: 'REGISTRAR_CODIGO_ACCESO', entity: 'Ticket', entityId: ticket.id });
  if (data.notifyClient) await notifyClient('TICKET_ABIERTO', { clientId: client.id, ticketId: ticket.id });
  if (ticket.assignedTechId && ticket.assignedTechId !== user.id) {
    await notifyUsers([ticket.assignedTechId], 'Nuevo trabajo asignado', `${ticket.number} · ${device.brand} ${device.model}`, `/tickets/${ticket.id}`);
  }
  res.status(201).json(ticket);
});

// ───────────────────────── Ficha ─────────────────────────

ticketsRouter.get('/:id', requirePermission('tickets.view'), async (req, res) => {
  const base = await getTicketForUser(req, param(req, 'id'));
  const t = await prisma.ticket.findUniqueOrThrow({
    where: { id: base.id },
    include: {
      client: true,
      device: { include: { category: true } },
      assignedTech: { select: { id: true, name: true, color: true } },
      createdBy: { select: { id: true, name: true } },
      deliveredBy: { select: { id: true, name: true } },
      qcBy: { select: { id: true, name: true } },
      branch: { select: { id: true, name: true } },
      department: { select: { id: true, name: true } },
      statusHistory: { orderBy: { createdAt: 'asc' }, include: { user: { select: { id: true, name: true } } } },
      activities: { orderBy: { createdAt: 'desc' }, include: { user: { select: { id: true, name: true } } } },
      technicalReport: { include: { updatedBy: { select: { name: true } } } },
      tests: { orderBy: { createdAt: 'desc' }, include: { user: { select: { id: true, name: true } } } },
      timeEntries: { orderBy: { startedAt: 'desc' }, include: { user: { select: { id: true, name: true } } } },
      materials: { orderBy: { createdAt: 'asc' }, include: { product: { select: { id: true, code: true, name: true } }, serial: true, addedBy: { select: { name: true } } } },
      partRequests: { orderBy: { createdAt: 'desc' }, include: { product: { select: { id: true, code: true, name: true, stock: true } }, supplier: { select: { id: true, name: true } }, requestedBy: { select: { name: true } } } },
      attachments: { orderBy: { createdAt: 'desc' }, include: { uploadedBy: { select: { name: true } } } },
      messages: { orderBy: { createdAt: 'asc' }, include: { author: { select: { id: true, name: true } } } },
      quotes: { orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, total: true, issueDate: true, validUntil: true } },
      invoices: { orderBy: { createdAt: 'desc' }, select: { id: true, number: true, status: true, total: true, issueDate: true, paymentStatus: true, type: true } },
      warranty: true,
      warrantyClaim: { include: { ticket: { select: { id: true, number: true } } } },
      parentTicket: { select: { id: true, number: true } },
      childTickets: { select: { id: true, number: true, status: true } },
    },
  });
  const company = await getCompany();
  const { accessCodeEnc, ...rest } = t;
  const user = req.auth!.user;
  const minutes = t.timeEntries.reduce((s, e) => s + (e.endedAt ? e.minutes : Math.round((Date.now() - e.startedAt.getTime()) / 60000)), 0);
  res.json({
    ...rest,
    hasAccessCode: Boolean(accessCodeEnc),
    canViewAccessCode: Boolean(accessCodeEnc) && (can(req, 'tickets.accessCode.manage') || (can(req, 'tickets.accessCode.view') && (user.role !== 'TECNICO' || t.assignedTechId === user.id))),
    overdue: !!t.estimatedDate && t.estimatedDate < new Date() && WORKSHOP_STATUSES.includes(t.status),
    allowedTransitions: allowedTransitions(t, user, { requireQualityControl: company.requireQualityControl }),
    requireQualityControl: company.requireQualityControl,
    totals: {
      minutes,
      materialsCost: t.materials.reduce((s, m) => s + m.unitCost.toNumber() * m.quantity, 0),
      materialsPrice: t.materials.reduce((s, m) => s + m.unitPrice.toNumber() * m.quantity, 0),
    },
    unreadClientMessages: t.messages.filter((m) => m.fromClient && !m.readAt).length,
  });
});

const updateSchema = z.object({
  incidentType: z.enum(INCIDENTS),
  priority: z.enum(PRIORITIES),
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
}).partial();

const TECH_FIELDS = new Set(['initialDiagnosis', 'internalNotes', 'publicNotes', 'estimatedDate', 'notifyDelay', 'delayReason']);

ticketsRouter.patch('/:id', requirePermission('tickets.update', 'tech.work'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const data = body(req, updateSchema);
  if (!can(req, 'tickets.update')) {
    assertCanWork(req, ticket);
    const extra = Object.keys(data).filter((k) => !TECH_FIELDS.has(k));
    if (extra.length) throw forbidden(`No puede modificar: ${extra.join(', ')}`);
  }
  if (CLOSED_STATUSES.includes(ticket.status) && req.auth!.user.role !== 'ADMIN') throw conflict('El ticket está cerrado');
  const { notifyDelay, delayReason, ...fields } = data;
  const updated = await prisma.ticket.update({ where: { id: ticket.id }, data: fields });
  const changes = diff(ticket, fields);
  if (Object.keys(changes).length) {
    await logActivity(prisma, ticket.id, req.auth!.user.id, 'NOTA', `Datos del ticket modificados: ${Object.keys(changes).join(', ')}`, { meta: changes as Prisma.InputJsonValue });
    await audit(req, { action: 'MODIFICAR', entity: 'Ticket', entityId: ticket.id, summary: ticket.number, changes });
  }
  const delayed = fields.estimatedDate && ticket.estimatedDate && fields.estimatedDate.getTime() > ticket.estimatedDate.getTime() + 3600_000;
  if (delayed && notifyDelay !== false) {
    await logActivity(prisma, ticket.id, req.auth!.user.id, 'NOTA', `Nueva fecha estimada: ${fields.estimatedDate!.toLocaleDateString('es-ES')}${delayReason ? ` · ${delayReason}` : ''}`, { isPublic: true });
    await notifyClient('REPARACION_RETRASADA', { clientId: ticket.clientId, ticketId: ticket.id, extra: delayReason ? { observaciones: `Motivo: ${delayReason}` } : undefined });
    await prisma.ticket.update({ where: { id: ticket.id }, data: { overdueNotifiedAt: new Date() } });
  }
  res.json(updated);
});

// ───────────────────────── Estado, asignación y control de calidad ─────────────────────────

ticketsRouter.post('/:id/status', requirePermission('tickets.view'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const data = body(req, z.object({ status: z.enum(STATUSES), comment: optStr(2000), notify: z.boolean().default(true) }));
  const updated = await changeStatus(req, ticket, data.status, { comment: data.comment, notify: data.notify });
  await audit(req, { action: 'CAMBIO_ESTADO', entity: 'Ticket', entityId: ticket.id, summary: `${ticket.number}: ${ticket.status} → ${data.status}` });
  res.json(updated);
});

ticketsRouter.post('/:id/assign', requirePermission('tickets.assign'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const { techId, comment } = body(req, z.object({ techId: z.string().nullable(), comment: optStr(1000) }));
  if (CLOSED_STATUSES.includes(ticket.status)) throw conflict('El ticket está cerrado');
  let techName = 'sin asignar';
  if (techId) {
    const tech = await prisma.user.findFirst({ where: { id: techId, active: true, role: { in: ['TECNICO', 'RESPONSABLE_TECNICO'] } } });
    if (!tech) throw badRequest('Técnico no válido');
    techName = tech.name;
  }
  const updated = await prisma.ticket.update({ where: { id: ticket.id }, data: { assignedTechId: techId, acceptedAt: null } });
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'ASIGNACION', `Asignado a ${techName}${comment ? ` · ${comment}` : ''}`);
  await audit(req, { action: 'ASIGNAR', entity: 'Ticket', entityId: ticket.id, summary: `${ticket.number} → ${techName}` });
  if (techId && techId !== req.auth!.user.id) await notifyUsers([techId], 'Nuevo trabajo asignado', `${ticket.number}${comment ? ` · ${comment}` : ''}`, `/tickets/${ticket.id}`);
  res.json(updated);
});

/** El técnico acepta el trabajo: se lo asigna y, si procede, inicia el diagnóstico. */
ticketsRouter.post('/:id/accept', requirePermission('tech.work'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const user = req.auth!.user;
  if (ticket.assignedTechId && ticket.assignedTechId !== user.id) throw forbidden('El ticket está asignado a otro técnico');
  if (CLOSED_STATUSES.includes(ticket.status)) throw conflict('El ticket está cerrado');
  await prisma.ticket.update({ where: { id: ticket.id }, data: { assignedTechId: user.id, acceptedAt: new Date() } });
  await logActivity(prisma, ticket.id, user.id, 'ASIGNACION', `Trabajo aceptado por ${user.name}`);
  let updated = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
  if (updated.status === 'RECIBIDO' || updated.status === 'PENDIENTE_DIAGNOSTICO') {
    updated = await changeStatus(req, updated, 'EN_DIAGNOSTICO');
  }
  await audit(req, { action: 'ACEPTAR_TRABAJO', entity: 'Ticket', entityId: ticket.id, summary: ticket.number });
  res.json(updated);
});

ticketsRouter.post('/:id/qc', requirePermission('tickets.qc'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const data = body(req, z.object({ approved: z.boolean(), notes: optStr(2000) }));
  if (ticket.status !== 'REPARADO') throw conflict('El control de calidad se realiza sobre tickets en estado "Reparado"');
  if (!data.approved && !data.notes) throw badRequest('Indique el motivo del rechazo');
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'CONTROL_CALIDAD', data.approved ? `Control de calidad superado${data.notes ? `: ${data.notes}` : ''}` : `Control de calidad no superado: ${data.notes}`);
  const updated = await changeStatus(req, ticket, data.approved ? 'PENDIENTE_RECOGIDA' : 'EN_REPARACION', { comment: data.notes ?? 'Control de calidad superado', via: 'qc' });
  await audit(req, { action: data.approved ? 'QC_APROBADO' : 'QC_RECHAZADO', entity: 'Ticket', entityId: ticket.id, summary: ticket.number });
  res.json(updated);
});

// ───────────────────────── Entrega ─────────────────────────

ticketsRouter.post('/:id/deliver', requirePermission('tickets.deliver'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const data = body(
    req,
    z.object({
      deliveredToName: reqStr(150, 'Indique quién recoge el equipo'),
      deliveredToDocument: optStr(30),
      deliveryNotes: optStr(2000),
      signature: optStr(3_000_000),
      createWarranty: z.boolean().default(true),
      warrantyDays: z.coerce.number().int().min(0).max(3650).optional(),
      notify: z.boolean().default(true),
    }),
  );
  if (!['PENDIENTE_RECOGIDA', 'NO_REPARABLE', 'CANCELADO'].includes(ticket.status)) {
    throw conflict('Solo pueden entregarse equipos pendientes de recogida, no reparables o cancelados');
  }
  const company = await getCompany();
  const user = req.auth!.user;
  const result = await prisma.$transaction(async (tx) => {
    if (data.signature) await saveDataUrl(data.signature, { kind: 'FIRMA_ENTREGA', ticketId: ticket.id, uploadedById: user.id }, tx);
    const r = await applyTransition(tx, ticket, 'ENTREGADO', user, {
      requireQualityControl: company.requireQualityControl,
      via: 'delivery',
      comment: data.deliveryNotes,
      extra: {
        deliveredById: user.id,
        deliveredToName: data.deliveredToName,
        deliveredToDocument: data.deliveredToDocument ?? null,
        deliveryNotes: data.deliveryNotes ?? null,
      },
    });
    await logActivity(tx, ticket.id, user.id, 'ENTREGA', `Equipo entregado a ${data.deliveredToName}${data.signature ? ' (firma registrada)' : ''}`, { isPublic: true });
    const days = data.warrantyDays ?? company.warrantyDays;
    if (r.ticket.outcome === 'REPARADO' && data.createWarranty && days > 0 && !ticket.isWarranty) {
      const start = new Date();
      await tx.warranty.create({
        data: {
          ticketId: ticket.id,
          deviceId: ticket.deviceId,
          clientId: ticket.clientId,
          startDate: start,
          endDate: new Date(start.getTime() + days * 86_400_000),
          terms: `Garantía de ${days} días sobre la avería reparada y las piezas sustituidas. No cubre daños por mal uso, golpes, líquidos o manipulación por terceros.`,
        },
      });
      await logActivity(tx, ticket.id, user.id, 'GARANTIA', `Garantía de reparación generada (${days} días)`, { isPublic: true });
    }
    if (company.accessCodeRetentionDays === 0 && ticket.accessCodeEnc) {
      await tx.ticket.update({ where: { id: ticket.id }, data: { accessCodeEnc: null, accessCodeRemovedAt: new Date() } });
      await logActivity(tx, ticket.id, user.id, 'SISTEMA', 'Código de acceso eliminado tras la entrega (RGPD)');
    }
    return r;
  });
  await afterTransition(result.ticket, result.events, user.id, data.notify);
  await audit(req, { action: 'ENTREGAR', entity: 'Ticket', entityId: ticket.id, summary: `${ticket.number} → ${data.deliveredToName}` });
  const pendingInvoices = await prisma.invoice.count({ where: { ticketId: ticket.id, status: 'EMITIDA', paymentStatus: { not: 'PAGADA' }, total: { gt: 0 } } });
  res.json({ ticket: result.ticket, pendingInvoices });
});

// ───────────────────────── Notas, archivos y firma ─────────────────────────

ticketsRouter.post('/:id/notes', requirePermission('tickets.update', 'tech.work'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const data = body(req, z.object({ content: reqStr(5000), isPublic: z.boolean().default(false) }));
  const a = await logActivity(prisma, ticket.id, req.auth!.user.id, 'NOTA', data.content, { isPublic: data.isPublic });
  res.status(201).json(a);
});

const ATTACH_KINDS = ['FOTO_RECEPCION', 'FOTO_SALIDA', 'FOTO_TECNICA', 'DOCUMENTO'] as const;

ticketsRouter.post('/:id/attachments', requirePermission('tickets.update', 'tech.work'), upload.array('files', 10), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const data = body(req, z.object({ kind: z.enum(ATTACH_KINDS), caption: optStr(250), isPublic: z.enum(['true', 'false']).default('false') }));
  if (!can(req, 'tickets.update')) assertCanWork(req, ticket);
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw badRequest('No se ha recibido ningún archivo');
  const saved = [];
  for (const f of files) {
    saved.push(
      await saveFile(f, {
        kind: data.kind,
        ticketId: ticket.id,
        caption: data.caption,
        isPublic: data.isPublic === 'true',
        uploadedById: req.auth!.user.id,
        imagesOnly: data.kind !== 'DOCUMENTO',
      }),
    );
  }
  const labels = { FOTO_RECEPCION: 'fotos de recepción', FOTO_SALIDA: 'fotos de salida', FOTO_TECNICA: 'fotos técnicas', DOCUMENTO: 'documentos' };
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'FOTO', `${saved.length} ${labels[data.kind]} añadid${saved.length === 1 ? 'o' : 'os'}`, { isPublic: data.isPublic === 'true' });
  res.status(201).json(saved);
});

ticketsRouter.post('/:id/reception-signature', requirePermission('tickets.create', 'tickets.update'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const { signature } = body(req, z.object({ signature: z.string().min(50).max(3_000_000) }));
  const att = await saveDataUrl(signature, { kind: 'FIRMA_RECEPCION', ticketId: ticket.id, uploadedById: req.auth!.user.id });
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'SISTEMA', 'Firma de conformidad del resguardo registrada');
  res.status(201).json(att);
});

// ───────────────────────── Código de acceso (dato especialmente protegido) ─────────────────────────

ticketsRouter.get('/:id/access-code', requirePermission('tickets.accessCode.view', 'tickets.accessCode.manage'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const user = req.auth!.user;
  if (!can(req, 'tickets.accessCode.manage') && ticket.assignedTechId !== user.id) {
    throw forbidden('Solo el técnico asignado puede consultar el código de acceso');
  }
  if (!ticket.accessCodeEnc) throw notFound('Código de acceso');
  const code = decrypt(ticket.accessCodeEnc);
  await audit(req, { action: 'VER_CODIGO_ACCESO', entity: 'Ticket', entityId: ticket.id, summary: ticket.number });
  await logActivity(prisma, ticket.id, user.id, 'SISTEMA', 'Consulta del código de acceso del equipo');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ type: ticket.accessCodeType, code });
});

ticketsRouter.put('/:id/access-code', requirePermission('tickets.accessCode.manage'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const data = body(req, z.object({ type: z.enum(['PIN', 'CONTRASENA', 'PATRON', 'OTRO']), code: reqStr(200) }));
  if (CLOSED_STATUSES.includes(ticket.status)) throw conflict('El ticket está cerrado');
  await prisma.ticket.update({ where: { id: ticket.id }, data: { accessCodeType: data.type, accessCodeEnc: encrypt(data.code), accessCodeRemovedAt: null } });
  await audit(req, { action: 'REGISTRAR_CODIGO_ACCESO', entity: 'Ticket', entityId: ticket.id, summary: ticket.number });
  res.json({ ok: true });
});

ticketsRouter.delete('/:id/access-code', requirePermission('tickets.accessCode.manage', 'tech.work'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  if (!can(req, 'tickets.accessCode.manage')) assertCanWork(req, ticket);
  await prisma.ticket.update({ where: { id: ticket.id }, data: { accessCodeEnc: null, accessCodeRemovedAt: new Date() } });
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'SISTEMA', 'Código de acceso eliminado');
  await audit(req, { action: 'ELIMINAR_CODIGO_ACCESO', entity: 'Ticket', entityId: ticket.id, summary: ticket.number });
  res.json({ ok: true });
});

// ───────────────────────── Mensajes con el cliente ─────────────────────────

ticketsRouter.post('/:id/messages', requirePermission('tickets.update', 'tech.work'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const data = body(req, z.object({ body: reqStr(5000), notify: z.boolean().default(true) }));
  const msg = await prisma.ticketMessage.create({ data: { ticketId: ticket.id, authorId: req.auth!.user.id, fromClient: false, body: data.body } });
  await prisma.ticketMessage.updateMany({ where: { ticketId: ticket.id, fromClient: true, readAt: null }, data: { readAt: new Date() } });
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'MENSAJE', 'Mensaje enviado al cliente');
  if (data.notify) await notifyClient('MENSAJE_SAT', { clientId: ticket.clientId, ticketId: ticket.id, extra: { mensaje: data.body } });
  res.status(201).json(msg);
});

ticketsRouter.post('/:id/messages/read', requirePermission('tickets.view'), async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  await prisma.ticketMessage.updateMany({ where: { ticketId: ticket.id, fromClient: true, readAt: null }, data: { readAt: new Date() } });
  res.json({ ok: true });
});

// ───────────────────────── Documentos ─────────────────────────

ticketsRouter.get('/:id/receipt.pdf', requirePermission('tickets.view'), async (req, res) => {
  const t = await getTicketForUser(req, param(req, 'id'));
  const { buffer, filename } = await renderReceiptPdf(t.id);
  sendPdf(res, buffer, filename);
});

ticketsRouter.get('/:id/label.pdf', requirePermission('tickets.view'), async (req, res) => {
  const t = await getTicketForUser(req, param(req, 'id'));
  const { copies } = query(req, z.object({ copies: z.coerce.number().int().min(1).max(10).default(1) }));
  const { buffer, filename } = await renderTicketLabelPdf(t.id, copies);
  sendPdf(res, buffer, filename);
});

ticketsRouter.get('/:id/delivery.pdf', requirePermission('tickets.view'), async (req, res) => {
  const t = await getTicketForUser(req, param(req, 'id'));
  const { buffer, filename } = await renderDeliveryPdf(t.id);
  sendPdf(res, buffer, filename);
});

ticketsRouter.get('/:id/report.pdf', requirePermission('tickets.view'), async (req, res) => {
  const t = await getTicketForUser(req, param(req, 'id'));
  const { buffer, filename } = await renderTechReportPdf(t.id);
  sendPdf(res, buffer, filename);
});
