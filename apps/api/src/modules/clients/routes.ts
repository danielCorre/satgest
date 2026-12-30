import { Router } from 'express';
import { z } from 'zod';
import { audit, diff } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { sendExport } from '../../lib/export.js';
import { body, optEmail, optStr, pageArgs, paged, paginationSchema, param, query, reqStr } from '../../lib/http.js';
import { nextClientCode } from '../../lib/numbering.js';
import { prisma } from '../../lib/prisma.js';
import { storage } from '../../lib/storage/index.js';
import { normalizeTaxId, validateSpanishTaxId } from '../../lib/validators.js';
import { requirePermission } from '../../middleware/auth.js';
import { createUserToken } from '../auth/routes.js';
import { notifyUserByEmail } from '../notifications/service.js';
import type { Prisma } from '../../generated/prisma/client.js';

export const clientsRouter = Router();

/** Estados que cierran un ticket (el resto se consideran abiertos). */
const CLOSED = ['ENTREGADO', 'CANCELADO'] as const;

const clientSchema = z.object({
  type: z.enum(['PARTICULAR', 'EMPRESA']).default('PARTICULAR'),
  name: reqStr(200, 'El nombre o razón social es obligatorio'),
  tradeName: optStr(200),
  taxId: optStr(30),
  email: optEmail,
  phone: optStr(30),
  phone2: optStr(30),
  address: optStr(250),
  postalCode: optStr(10),
  city: optStr(100),
  province: optStr(100),
  country: z.string().trim().max(60).default('España'),
  contactPerson: optStr(150),
  notes: optStr(5000),
  preferredChannel: z.enum(['EMAIL', 'WHATSAPP', 'AMBOS', 'NINGUNO']).default('EMAIL'),
  privacyAccepted: z.boolean().optional(),
  marketingConsent: z.boolean().default(false),
  branchId: optStr(40),
  active: z.boolean().optional(),
});

async function checkTaxId(taxId: string | null | undefined, excludeId?: string) {
  if (!taxId) return null;
  const v = normalizeTaxId(taxId);
  if (validateSpanishTaxId(v) === false) throw badRequest('Datos no válidos', { fields: { taxId: 'El DNI/NIE/CIF no es válido (dígito de control incorrecto)' } });
  const dup = await prisma.client.findFirst({ where: { taxId: v, id: excludeId ? { not: excludeId } : undefined, anonymizedAt: null } });
  if (dup) throw conflict(`Ya existe el cliente ${dup.code} (${dup.name}) con ese NIF`, { clientId: dup.id });
  return v;
}

const listSchema = paginationSchema.extend({
  type: z.enum(['PARTICULAR', 'EMPRESA']).optional(),
  active: z.enum(['true', 'false', 'all']).default('true'),
  export: z.enum(['csv', 'xlsx']).optional(),
});

function buildWhere(q: z.infer<typeof listSchema>): Prisma.ClientWhereInput {
  const where: Prisma.ClientWhereInput = {
    type: q.type,
    active: q.active === 'all' ? undefined : q.active === 'true',
  };
  if (q.q) {
    const term = q.q.trim();
    const digits = term.replace(/\D/g, '');
    where.OR = [
      { name: { contains: term, mode: 'insensitive' } },
      { tradeName: { contains: term, mode: 'insensitive' } },
      { email: { contains: term, mode: 'insensitive' } },
      { taxId: { contains: normalizeTaxId(term), mode: 'insensitive' } },
      { code: { contains: term, mode: 'insensitive' } },
      { contactPerson: { contains: term, mode: 'insensitive' } },
      ...(digits.length >= 3 ? [{ phone: { contains: digits } }, { phone2: { contains: digits } }] : []),
    ];
  }
  return where;
}

clientsRouter.get('/', requirePermission('clients.view'), async (req, res) => {
  const q = query(req, listSchema);
  const where = buildWhere(q);
  const sortable = ['name', 'code', 'createdAt', 'city'];
  const orderBy = { [sortable.includes(q.sort ?? '') ? q.sort! : 'createdAt']: q.dir } as Prisma.ClientOrderByWithRelationInput;

  if (q.export) {
    const rows = await prisma.client.findMany({ where, orderBy, take: 50_000 });
    return sendExport(res, q.export, 'clientes', [
      { header: 'Código', value: (c) => c.code },
      { header: 'Tipo', value: (c) => c.type },
      { header: 'Nombre / razón social', value: (c) => c.name, width: 35 },
      { header: 'NIF', value: (c) => c.taxId },
      { header: 'Teléfono', value: (c) => c.phone },
      { header: 'Email', value: (c) => c.email, width: 30 },
      { header: 'Dirección', value: (c) => c.address, width: 35 },
      { header: 'CP', value: (c) => c.postalCode },
      { header: 'Población', value: (c) => c.city },
      { header: 'Provincia', value: (c) => c.province },
      { header: 'Persona de contacto', value: (c) => c.contactPerson },
      { header: 'Fecha de alta', value: (c) => c.createdAt },
    ], rows);
  }

  const [items, total] = await Promise.all([
    prisma.client.findMany({
      where,
      orderBy,
      ...pageArgs(q),
      include: { _count: { select: { devices: true, tickets: true } } },
    }),
    prisma.client.count({ where }),
  ]);
  const open = await prisma.ticket.groupBy({
    by: ['clientId'],
    where: { clientId: { in: items.map((c) => c.id) }, status: { notIn: [...CLOSED] } },
    _count: true,
  });
  const openMap = new Map(open.map((o) => [o.clientId, o._count]));
  res.json(paged(items.map((c) => ({ ...c, openTickets: openMap.get(c.id) ?? 0 })), total, q));
});

clientsRouter.post('/', requirePermission('clients.create'), async (req, res) => {
  const { privacyAccepted, ...data } = body(req, clientSchema);
  const taxId = await checkTaxId(data.taxId);
  const client = await prisma.$transaction(async (tx) =>
    tx.client.create({
      data: {
        ...data,
        taxId,
        code: await nextClientCode(tx),
        branchId: data.branchId ?? req.auth!.user.branchId,
        privacyAcceptedAt: privacyAccepted ? new Date() : null,
      },
    }),
  );
  await audit(req, { action: 'CREAR', entity: 'Client', entityId: client.id, summary: `${client.code} ${client.name}` });
  res.status(201).json(client);
});

clientsRouter.get('/:id', requirePermission('clients.view'), async (req, res) => {
  const id = param(req, 'id');
  const client = await prisma.client.findUnique({
    where: { id },
    include: {
      branch: { select: { id: true, name: true } },
      devices: { include: { category: true, _count: { select: { tickets: true } } }, orderBy: { createdAt: 'desc' } },
      users: { select: { id: true, email: true, name: true, active: true, lastLoginAt: true, passwordHash: true, createdAt: true } },
    },
  });
  if (!client) throw notFound('Cliente');

  const [openTickets, closedTickets, invoiced, pending, quotesPending] = await Promise.all([
    prisma.ticket.count({ where: { clientId: id, status: { notIn: [...CLOSED] } } }),
    prisma.ticket.count({ where: { clientId: id, status: { in: [...CLOSED] } } }),
    prisma.invoice.aggregate({ where: { clientId: id, status: { not: 'BORRADOR' } }, _sum: { total: true } }),
    prisma.invoice.aggregate({ where: { clientId: id, status: 'EMITIDA', paymentStatus: { not: 'PAGADA' }, total: { gt: 0 } }, _sum: { total: true, paidAmount: true } }),
    prisma.quote.count({ where: { clientId: id, status: { in: ['ENVIADO', 'PENDIENTE_APROBACION'] } } }),
  ]);

  res.json({
    ...client,
    users: client.users.map(({ passwordHash, ...u }) => ({ ...u, activated: Boolean(passwordHash) })),
    stats: {
      openTickets,
      closedTickets,
      totalInvoiced: invoiced._sum.total?.toNumber() ?? 0,
      pendingAmount: (pending._sum.total?.toNumber() ?? 0) - (pending._sum.paidAmount?.toNumber() ?? 0),
      quotesPending,
    },
  });
});

clientsRouter.patch('/:id', requirePermission('clients.update'), async (req, res) => {
  const id = param(req, 'id');
  const { privacyAccepted, ...data } = body(req, clientSchema.partial());
  const before = await prisma.client.findUnique({ where: { id } });
  if (!before) throw notFound('Cliente');
  if (before.anonymizedAt) throw conflict('El cliente fue anonimizado y no puede modificarse');
  const taxId = data.taxId !== undefined ? await checkTaxId(data.taxId, id) : undefined;
  const client = await prisma.client.update({
    where: { id },
    data: {
      ...data,
      taxId,
      privacyAcceptedAt: privacyAccepted === undefined ? undefined : privacyAccepted ? (before.privacyAcceptedAt ?? new Date()) : null,
    },
  });
  await audit(req, { action: 'MODIFICAR', entity: 'Client', entityId: id, summary: client.code, changes: diff(before, { ...data, taxId }) });
  res.json(client);
});

clientsRouter.delete('/:id', requirePermission('clients.delete'), async (req, res) => {
  const id = param(req, 'id');
  const client = await prisma.client.findUnique({
    where: { id },
    include: { _count: { select: { tickets: true, invoices: true, quotes: true } } },
  });
  if (!client) throw notFound('Cliente');
  const { tickets, invoices, quotes } = client._count;
  if (tickets || invoices || quotes) {
    throw conflict(
      `El cliente tiene historial (${tickets} tickets, ${quotes} presupuestos, ${invoices} facturas) y no puede eliminarse. Puede desactivarlo o anonimizarlo (RGPD).`,
    );
  }
  await prisma.$transaction([
    prisma.device.deleteMany({ where: { clientId: id } }),
    prisma.user.deleteMany({ where: { clientId: id } }),
    prisma.client.delete({ where: { id } }),
  ]);
  await audit(req, { action: 'ELIMINAR', entity: 'Client', entityId: id, summary: `${client.code} ${client.name}` });
  res.json({ ok: true });
});

/** Derecho de supresión (RGPD): elimina los datos personales conservando los documentos fiscales. */
clientsRouter.post('/:id/anonymize', requirePermission('clients.delete'), async (req, res) => {
  const id = param(req, 'id');
  const { confirm } = body(req, z.object({ confirm: z.literal(true, { message: 'Debe confirmar la anonimización' }) }));
  void confirm;
  const client = await prisma.client.findUnique({ where: { id } });
  if (!client) throw notFound('Cliente');
  const open = await prisma.ticket.count({ where: { clientId: id, status: { notIn: [...CLOSED] } } });
  if (open) throw conflict('El cliente tiene reparaciones en curso. Ciérrelas antes de anonimizar.');
  // Firmas manuscritas y documentos adjuntos identifican a la persona: se eliminan. Las fotos
  // técnicas del equipo se conservan (sin vínculo identificable) como evidencia de la reparación.
  const personalFiles = await prisma.attachment.findMany({
    where: {
      kind: { in: ['FIRMA_RECEPCION', 'FIRMA_ENTREGA', 'DOCUMENTO'] },
      OR: [{ ticket: { clientId: id } }, { device: { clientId: id } }],
    },
    select: { id: true, storageKey: true },
  });
  await prisma.$transaction([
    prisma.attachment.deleteMany({ where: { id: { in: personalFiles.map((f) => f.id) } } }),
    prisma.client.update({
      where: { id },
      data: {
        name: `Cliente anonimizado ${client.code}`,
        tradeName: null,
        taxId: null,
        email: null,
        phone: null,
        phone2: null,
        address: null,
        postalCode: null,
        city: null,
        province: null,
        contactPerson: null,
        notes: null,
        marketingConsent: false,
        preferredChannel: 'NINGUNO',
        active: false,
        anonymizedAt: new Date(),
      },
    }),
    prisma.user.deleteMany({ where: { clientId: id } }),
    prisma.ticket.updateMany({ where: { clientId: id }, data: { accessCodeEnc: null, accessCodeRemovedAt: new Date(), deliveredToName: null, deliveredToDocument: null } }),
    prisma.ticketMessage.deleteMany({ where: { ticket: { clientId: id }, fromClient: true } }),
    prisma.outboundMessage.updateMany({ where: { clientId: id }, data: { recipient: '[anonimizado]', body: '[anonimizado]', subject: null } }),
  ]);
  for (const f of personalFiles) await storage.delete(f.storageKey).catch(() => undefined);
  await audit(req, { action: 'ANONIMIZAR', entity: 'Client', entityId: id, summary: client.code, changes: { archivosEliminados: personalFiles.length } });
  res.json({ ok: true });
});

/** Derecho de acceso / portabilidad (RGPD): exporta todos los datos del cliente en JSON. */
clientsRouter.get('/:id/data-export', requirePermission('clients.delete'), async (req, res) => {
  const id = param(req, 'id');
  const data = await prisma.client.findUnique({
    where: { id },
    include: {
      devices: true,
      tickets: { include: { statusHistory: true, activities: { where: { isPublic: true } }, technicalReport: true, materials: true, messages: true } },
      quotes: { include: { lines: true, events: true } },
      invoices: { where: { status: { not: 'BORRADOR' } }, include: { lines: true, payments: true } },
      warranties: true,
      outboundMessages: true,
    },
  });
  if (!data) throw notFound('Cliente');
  const sanitized = { ...data, tickets: data.tickets.map(({ accessCodeEnc, ...t }) => ({ ...t, accessCode: accessCodeEnc ? '[cifrado]' : null })) };
  await audit(req, { action: 'EXPORTAR_DATOS', entity: 'Client', entityId: id, summary: 'Exportación RGPD' });
  res.setHeader('Content-Disposition', `attachment; filename="datos-${data.code}.json"`);
  res.json(sanitized);
});

// ── Acceso al portal de clientes ──

clientsRouter.post('/:id/portal-users', requirePermission('clients.portal'), async (req, res) => {
  const id = param(req, 'id');
  const data = body(req, z.object({ email: z.string().trim().toLowerCase().email('Correo no válido'), name: reqStr(120) }));
  const client = await prisma.client.findUnique({ where: { id } });
  if (!client || client.anonymizedAt) throw notFound('Cliente');
  const existing = await prisma.user.findUnique({ where: { email: data.email } });
  if (existing) throw conflict('Ya existe un usuario con ese correo electrónico');
  const user = await prisma.user.create({ data: { email: data.email, name: data.name, role: 'CLIENTE', clientId: id } });
  const link = await createUserToken(user.id, 'ACTIVACION');
  const msg = await notifyUserByEmail('ACCESO_PORTAL', user, link);
  await audit(req, { action: 'CREAR_ACCESO_PORTAL', entity: 'Client', entityId: id, summary: data.email });
  res.status(201).json({ user: { id: user.id, email: user.email, name: user.name }, activationLink: link, messageId: msg.id });
});

clientsRouter.post('/:id/portal-users/:userId/resend', requirePermission('clients.portal'), async (req, res) => {
  const user = await prisma.user.findFirst({ where: { id: param(req, 'userId'), clientId: param(req, 'id'), role: 'CLIENTE' } });
  if (!user) throw notFound('Usuario');
  const link = await createUserToken(user.id, user.passwordHash ? 'RESTABLECER' : 'ACTIVACION');
  await notifyUserByEmail(user.passwordHash ? 'RESTABLECER_CONTRASENA' : 'ACCESO_PORTAL', user, link);
  await audit(req, { action: 'REENVIAR_ACCESO_PORTAL', entity: 'Client', entityId: user.clientId, summary: user.email });
  res.json({ ok: true, activationLink: link });
});

clientsRouter.patch('/:id/portal-users/:userId', requirePermission('clients.portal'), async (req, res) => {
  const { active } = body(req, z.object({ active: z.boolean() }));
  const user = await prisma.user.findFirst({ where: { id: param(req, 'userId'), clientId: param(req, 'id'), role: 'CLIENTE' } });
  if (!user) throw notFound('Usuario');
  await prisma.user.update({ where: { id: user.id }, data: { active } });
  if (!active) await prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(req, { action: active ? 'ACTIVAR_ACCESO_PORTAL' : 'DESACTIVAR_ACCESO_PORTAL', entity: 'Client', entityId: user.clientId, summary: user.email });
  res.json({ ok: true });
});
