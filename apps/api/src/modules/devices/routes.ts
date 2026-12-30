import { Router } from 'express';
import { z } from 'zod';
import { audit, diff } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { sendExport, sendPdf } from '../../lib/export.js';
import { saveFile, upload } from '../../lib/files.js';
import { body, optDate, optStr, pageArgs, paged, paginationSchema, param, query, reqStr } from '../../lib/http.js';
import { renderDeviceLabelPdf } from '../../lib/pdf/ticket-docs.js';
import { prisma } from '../../lib/prisma.js';
import { can, requirePermission } from '../../middleware/auth.js';
import { notifyClient } from '../notifications/service.js';
import type { Prisma } from '../../generated/prisma/client.js';

export const devicesRouter = Router();

const deviceSchema = z.object({
  clientId: reqStr(40, 'Seleccione el cliente'),
  categoryId: reqStr(40, 'Seleccione la categoría'),
  brand: reqStr(100, 'La marca es obligatoria'),
  model: reqStr(150, 'El modelo es obligatorio'),
  serialNumber: optStr(100),
  inventoryNumber: optStr(100),
  purchaseDate: optDate,
  physicalCondition: optStr(1000),
  accessories: optStr(1000),
  description: optStr(5000),
  notes: optStr(5000),
  active: z.boolean().optional(),
});

const listSchema = paginationSchema.extend({
  clientId: z.string().optional(),
  categoryId: z.string().optional(),
  export: z.enum(['csv', 'xlsx']).optional(),
});

devicesRouter.get('/', requirePermission('devices.view'), async (req, res) => {
  const q = query(req, listSchema);
  const where: Prisma.DeviceWhereInput = { clientId: q.clientId, categoryId: q.categoryId };
  if (q.q) {
    where.OR = [
      { serialNumber: { contains: q.q, mode: 'insensitive' } },
      { inventoryNumber: { contains: q.q, mode: 'insensitive' } },
      { brand: { contains: q.q, mode: 'insensitive' } },
      { model: { contains: q.q, mode: 'insensitive' } },
      { client: { name: { contains: q.q, mode: 'insensitive' } } },
    ];
  }
  const include = { client: { select: { id: true, name: true, code: true } }, category: true, _count: { select: { tickets: true } } } as const;
  if (q.export) {
    const rows = await prisma.device.findMany({ where, include, orderBy: { createdAt: 'desc' }, take: 50_000 });
    return sendExport(res, q.export, 'equipos', [
      { header: 'Cliente', value: (d) => d.client.name, width: 30 },
      { header: 'Categoría', value: (d) => d.category.name },
      { header: 'Marca', value: (d) => d.brand },
      { header: 'Modelo', value: (d) => d.model },
      { header: 'Nº serie', value: (d) => d.serialNumber },
      { header: 'Nº inventario', value: (d) => d.inventoryNumber },
      { header: 'Fecha de compra', value: (d) => d.purchaseDate },
      { header: 'Intervenciones', value: (d) => d._count.tickets },
      { header: 'Alta', value: (d) => d.createdAt },
    ], rows);
  }
  const [items, total] = await Promise.all([
    prisma.device.findMany({ where, include, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    prisma.device.count({ where }),
  ]);
  res.json(paged(items, total, q));
});

/** Búsqueda por número de serie para detectar equipos ya registrados durante la recepción. */
devicesRouter.get('/lookup', requirePermission('devices.view'), async (req, res) => {
  const { serial } = query(req, z.object({ serial: z.string().trim().min(3).max(100) }));
  const devices = await prisma.device.findMany({
    where: { serialNumber: { equals: serial, mode: 'insensitive' } },
    include: { client: { select: { id: true, name: true, code: true } }, category: true },
    take: 5,
  });
  res.json(devices);
});

devicesRouter.post('/', requirePermission('devices.create'), async (req, res) => {
  const data = body(req, deviceSchema.extend({ notifyClient: z.boolean().default(false) }));
  const { notifyClient: notify, ...rest } = data;
  const client = await prisma.client.findUnique({ where: { id: rest.clientId } });
  if (!client || client.anonymizedAt) throw badRequest('Cliente no válido');
  const device = await prisma.device.create({ data: rest, include: { category: true } });
  await audit(req, { action: 'CREAR', entity: 'Device', entityId: device.id, summary: `${device.brand} ${device.model} · ${client.code}` });
  if (notify) await notifyClient('EQUIPO_REGISTRADO', { clientId: client.id, extra: { equipo: `${device.brand} ${device.model}`, equipo_serie: device.serialNumber ?? '-' } });
  res.status(201).json(device);
});

devicesRouter.get('/:id', requirePermission('devices.view'), async (req, res) => {
  const device = await prisma.device.findUnique({
    where: { id: param(req, 'id') },
    include: {
      client: { select: { id: true, name: true, code: true, phone: true, email: true } },
      category: true,
      attachments: { orderBy: { createdAt: 'desc' } },
      warranties: { orderBy: { endDate: 'desc' }, include: { ticket: { select: { id: true, number: true } } } },
      tickets: {
        orderBy: { receivedAt: 'desc' },
        select: {
          id: true,
          number: true,
          status: true,
          receivedAt: true,
          deliveredAt: true,
          problemDescription: true,
          outcome: true,
          isWarranty: true,
          assignedTech: { select: { name: true } },
          technicalReport: { select: { diagnosis: true, solution: true } },
        },
      },
    },
  });
  if (!device) throw notFound('Equipo');
  res.json(device);
});

devicesRouter.patch('/:id', requirePermission('devices.update'), async (req, res) => {
  const id = param(req, 'id');
  const data = body(req, deviceSchema.partial());
  const before = await prisma.device.findUnique({ where: { id } });
  if (!before) throw notFound('Equipo');
  if (data.clientId && data.clientId !== before.clientId && !can(req, 'clients.update')) {
    throw badRequest('No tiene permisos para cambiar el propietario del equipo');
  }
  const device = await prisma.device.update({ where: { id }, data });
  await audit(req, { action: 'MODIFICAR', entity: 'Device', entityId: id, changes: diff(before, data) });
  res.json(device);
});

devicesRouter.delete('/:id', requirePermission('devices.delete'), async (req, res) => {
  const id = param(req, 'id');
  const used = await prisma.ticket.count({ where: { deviceId: id } });
  if (used) throw conflict('El equipo tiene intervenciones registradas y no puede eliminarse. Puede marcarlo como inactivo.');
  await prisma.device.delete({ where: { id } });
  await audit(req, { action: 'ELIMINAR', entity: 'Device', entityId: id });
  res.json({ ok: true });
});

devicesRouter.post('/:id/photos', requirePermission('devices.update', 'devices.create'), upload.array('files', 10), async (req, res) => {
  const id = param(req, 'id');
  const device = await prisma.device.findUnique({ where: { id } });
  if (!device) throw notFound('Equipo');
  const files = (req.files as Express.Multer.File[] | undefined) ?? [];
  if (!files.length) throw badRequest('No se ha recibido ningún archivo');
  const { caption } = body(req, z.object({ caption: optStr(250) }));
  const saved = [];
  for (const f of files) saved.push(await saveFile(f, { kind: 'FOTO_EQUIPO', deviceId: id, caption, uploadedById: req.auth!.user.id }));
  await audit(req, { action: 'SUBIR_FOTOS', entity: 'Device', entityId: id, summary: `${saved.length} archivo(s)` });
  res.status(201).json(saved);
});

devicesRouter.get('/:id/label.pdf', requirePermission('devices.view'), async (req, res) => {
  const { buffer, filename } = await renderDeviceLabelPdf(param(req, 'id'));
  sendPdf(res, buffer, filename);
});
