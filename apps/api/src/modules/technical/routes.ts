import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { body, optDate, optStr, param, query, reqStr } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { can, requirePermission } from '../../middleware/auth.js';
import { checkLowStock, moveStock } from '../inventory/service.js';
import { notifyRoles, notifyUsers } from '../notifications/service.js';
import { assertCanWork, changeStatus, getTicketForUser, logActivity } from '../tickets/service.js';
import type { Prisma } from '../../generated/prisma/client.js';

/** Rutas de trabajo técnico sobre un ticket: /api/tickets/:id/... */
export const technicalRouter = Router();
technicalRouter.use(requirePermission('tech.work', 'tickets.view'));

// ── Ficha técnica ──

const reportSchema = z.object({
  detectedProblem: optStr(5000),
  cause: optStr(5000),
  diagnosis: optStr(5000),
  solution: optStr(5000),
  replacedComponents: optStr(5000),
  testsSummary: optStr(5000),
  finalResult: optStr(5000),
  recommendations: optStr(5000),
});

technicalRouter.put('/:id/report', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const data = body(req, reportSchema.partial());
  const before = await prisma.technicalReport.findUnique({ where: { ticketId: ticket.id } });
  const report = await prisma.technicalReport.upsert({
    where: { ticketId: ticket.id },
    create: { ticketId: ticket.id, ...data, updatedById: req.auth!.user.id },
    update: { ...data, updatedById: req.auth!.user.id },
  });
  const user = req.auth!.user.id;
  if (data.diagnosis && data.diagnosis !== before?.diagnosis) {
    await logActivity(prisma, ticket.id, user, 'DIAGNOSTICO', data.diagnosis, { isPublic: true });
  }
  if (data.solution && data.solution !== before?.solution) {
    await logActivity(prisma, ticket.id, user, 'SOLUCION', data.solution, { isPublic: true });
  }
  await logActivity(prisma, ticket.id, user, 'COMENTARIO_TECNICO', 'Ficha técnica actualizada');
  res.json(report);
});

technicalRouter.post('/:id/comments', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const data = body(req, z.object({ content: reqStr(5000), isPublic: z.boolean().default(false) }));
  res.status(201).json(await logActivity(prisma, ticket.id, req.auth!.user.id, 'COMENTARIO_TECNICO', data.content, { isPublic: data.isPublic }));
});

// ── Pruebas de funcionamiento ──

technicalRouter.post('/:id/tests', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const data = body(req, z.object({ description: reqStr(500), passed: z.boolean(), notes: optStr(2000) }));
  const test = await prisma.ticketTest.create({ data: { ticketId: ticket.id, userId: req.auth!.user.id, ...data } });
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'PRUEBA', `Prueba "${data.description}": ${data.passed ? 'correcta' : 'fallida'}`, { isPublic: true });
  res.status(201).json(test);
});

technicalRouter.delete('/:id/tests/:testId', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  await prisma.ticketTest.deleteMany({ where: { id: param(req, 'testId'), ticketId: ticket.id } });
  res.json({ ok: true });
});

// ── Control de tiempos ──

technicalRouter.post('/:id/time/start', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const userId = req.auth!.user.id;
  const now = new Date();
  // Solo un cronómetro en marcha por técnico: se detiene el anterior.
  const running = await prisma.timeEntry.findMany({ where: { userId, endedAt: null } });
  for (const r of running) {
    await prisma.timeEntry.update({ where: { id: r.id }, data: { endedAt: now, minutes: Math.max(1, Math.round((now.getTime() - r.startedAt.getTime()) / 60000)) } });
  }
  const entry = await prisma.timeEntry.create({ data: { ticketId: ticket.id, userId, startedAt: now } });
  res.status(201).json(entry);
});

technicalRouter.post('/:id/time/stop', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const { description, billable } = body(req, z.object({ description: optStr(500), billable: z.boolean().default(true) }));
  const entry = await prisma.timeEntry.findFirst({ where: { ticketId: ticket.id, userId: req.auth!.user.id, endedAt: null } });
  if (!entry) throw conflict('No hay ningún cronómetro en marcha para este ticket');
  const now = new Date();
  const minutes = Math.max(1, Math.round((now.getTime() - entry.startedAt.getTime()) / 60000));
  const updated = await prisma.timeEntry.update({ where: { id: entry.id }, data: { endedAt: now, minutes, description, billable } });
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'TIEMPO', `Tiempo registrado: ${Math.floor(minutes / 60)} h ${minutes % 60} min${description ? ` · ${description}` : ''}`);
  res.json(updated);
});

technicalRouter.post('/:id/time', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const data = body(
    req,
    z.object({ startedAt: optDate, minutes: z.coerce.number().int().min(1).max(24 * 60), description: optStr(500), billable: z.boolean().default(true) }),
  );
  const startedAt = data.startedAt ?? new Date(Date.now() - data.minutes * 60000);
  const entry = await prisma.timeEntry.create({
    data: {
      ticketId: ticket.id,
      userId: req.auth!.user.id,
      startedAt,
      endedAt: new Date(startedAt.getTime() + data.minutes * 60000),
      minutes: data.minutes,
      description: data.description,
      billable: data.billable,
    },
  });
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'TIEMPO', `Tiempo registrado: ${Math.floor(data.minutes / 60)} h ${data.minutes % 60} min${data.description ? ` · ${data.description}` : ''}`);
  res.status(201).json(entry);
});

technicalRouter.delete('/:id/time/:entryId', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  const entry = await prisma.timeEntry.findFirst({ where: { id: param(req, 'entryId'), ticketId: ticket.id } });
  if (!entry) throw notFound('Registro de tiempo');
  if (entry.userId !== req.auth!.user.id && !can(req, 'tickets.assign')) throw forbidden('Solo puede eliminar sus propios registros');
  await prisma.timeEntry.delete({ where: { id: entry.id } });
  await audit(req, { action: 'ELIMINAR_TIEMPO', entity: 'Ticket', entityId: ticket.id, summary: `${entry.minutes} min` });
  res.json({ ok: true });
});

// ── Materiales y repuestos utilizados ──

technicalRouter.post('/:id/materials', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const data = body(
    req,
    z.object({
      productId: optStr(40),
      serialId: optStr(40),
      description: optStr(300),
      quantity: z.coerce.number().int().min(1).max(10000),
      unitPrice: z.coerce.number().min(0).max(1_000_000).optional(),
      unitCost: z.coerce.number().min(0).max(1_000_000).optional(),
    }),
  );
  const user = req.auth!.user;
  const material = await prisma.$transaction(async (tx) => {
    if (data.productId) {
      const product = await tx.product.findUnique({ where: { id: data.productId } });
      if (!product || !product.active) throw badRequest('Producto no válido');
      let serialNumber: string | null = null;
      if (product.serialTracked) {
        if (!data.serialId) throw badRequest('Este producto requiere seleccionar el número de serie');
        if (data.quantity !== 1) throw badRequest('Los productos con número de serie se añaden de uno en uno');
        const serial = await tx.productSerial.findFirst({ where: { id: data.serialId, productId: product.id, status: 'EN_STOCK' } });
        if (!serial) throw badRequest('Número de serie no disponible');
        await tx.productSerial.update({ where: { id: serial.id }, data: { status: 'USADO' } });
        serialNumber = serial.serialNumber;
      }
      await moveStock(tx, {
        productId: product.id,
        type: 'CONSUMO_TICKET',
        quantity: -data.quantity,
        unitCost: product.purchasePrice.toNumber(),
        reason: `Consumo en ${ticket.number}`,
        ticketId: ticket.id,
        serials: serialNumber ? [serialNumber] : [],
        userId: user.id,
      });
      const m = await tx.ticketMaterial.create({
        data: {
          ticketId: ticket.id,
          productId: product.id,
          serialId: data.serialId ?? null,
          description: data.description ?? `${product.name}${serialNumber ? ` (S/N ${serialNumber})` : ''}`,
          quantity: data.quantity,
          unitCost: product.purchasePrice,
          unitPrice: data.unitPrice ?? product.salePrice,
          addedById: user.id,
        },
      });
      await logActivity(tx, ticket.id, user.id, 'MATERIAL', `Material añadido: ${data.quantity} × ${m.description}`);
      return m;
    }
    if (!data.description) throw badRequest('Indique la descripción del material');
    const m = await tx.ticketMaterial.create({
      data: { ticketId: ticket.id, description: data.description, quantity: data.quantity, unitCost: data.unitCost ?? 0, unitPrice: data.unitPrice ?? 0, addedById: user.id },
    });
    await logActivity(tx, ticket.id, user.id, 'MATERIAL', `Material añadido (fuera de inventario): ${data.quantity} × ${m.description}`);
    return m;
  });
  if (material.productId) await checkLowStock([material.productId]);
  res.status(201).json(material);
});

technicalRouter.delete('/:id/materials/:materialId', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const material = await prisma.ticketMaterial.findFirst({ where: { id: param(req, 'materialId'), ticketId: ticket.id }, include: { serial: true } });
  if (!material) throw notFound('Material');
  const invoiced = await prisma.invoice.count({ where: { ticketId: ticket.id, status: 'EMITIDA' } });
  if (invoiced) throw conflict('El ticket ya está facturado: no se pueden retirar materiales');
  await prisma.$transaction(async (tx) => {
    if (material.productId) {
      await moveStock(tx, {
        productId: material.productId,
        type: 'DEVOLUCION_TICKET',
        quantity: material.quantity,
        unitCost: material.unitCost.toNumber(),
        reason: `Devolución desde ${ticket.number}`,
        ticketId: ticket.id,
        serials: material.serial ? [material.serial.serialNumber] : [],
        userId: req.auth!.user.id,
      });
      if (material.serialId) {
        await tx.ticketMaterial.update({ where: { id: material.id }, data: { serialId: null } });
        await tx.productSerial.update({ where: { id: material.serialId }, data: { status: 'EN_STOCK' } });
      }
    }
    await tx.ticketMaterial.delete({ where: { id: material.id } });
    await logActivity(tx, ticket.id, req.auth!.user.id, 'MATERIAL', `Material retirado: ${material.quantity} × ${material.description}`);
  });
  res.json({ ok: true });
});

// ── Solicitudes de repuestos ──

technicalRouter.post('/:id/part-requests', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const data = body(
    req,
    z.object({
      productId: optStr(40),
      supplierId: optStr(40),
      description: reqStr(300),
      quantity: z.coerce.number().int().min(1).max(1000).default(1),
      notes: optStr(2000),
      setPending: z.boolean().default(false),
    }),
  );
  const { setPending, ...rest } = data;
  const pr = await prisma.partRequest.create({ data: { ...rest, ticketId: ticket.id, requestedById: req.auth!.user.id } });
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'REPUESTO', `Repuesto solicitado: ${data.quantity} × ${data.description}`);
  await notifyRoles(['RESPONSABLE_TECNICO', 'ADMIN'], 'Nueva solicitud de repuesto', `${ticket.number}: ${data.quantity} × ${data.description}`, '/inventario/solicitudes', req.auth!.user.id);
  if (setPending && ['EN_DIAGNOSTICO', 'EN_REPARACION', 'PRESUPUESTO_APROBADO'].includes(ticket.status)) {
    await changeStatus(req, ticket, 'PENDIENTE_REPUESTOS', { comment: `Pendiente de: ${data.description}` });
  }
  res.status(201).json(pr);
});

/** Espacio de trabajo del técnico: cronómetro activo, cola de trabajo y solicitudes de repuestos. */
export const workshopRouter = Router();

workshopRouter.get('/timer', async (req, res) => {
  const entry = await prisma.timeEntry.findFirst({
    where: { userId: req.auth!.user.id, endedAt: null },
    include: { ticket: { select: { id: true, number: true } } },
  });
  res.json(entry);
});

workshopRouter.get('/summary', async (req, res) => {
  const userId = req.auth!.user.id;
  const open = { notIn: ['ENTREGADO', 'CANCELADO'] as ('ENTREGADO' | 'CANCELADO')[] };
  const [assigned, pendingAcceptance, unassigned, inRepair, testing, waitingParts, minutesToday] = await Promise.all([
    prisma.ticket.count({ where: { assignedTechId: userId, status: open } }),
    prisma.ticket.count({ where: { assignedTechId: userId, acceptedAt: null, status: open } }),
    prisma.ticket.count({ where: { assignedTechId: null, status: { in: ['RECIBIDO', 'PENDIENTE_DIAGNOSTICO'] } } }),
    prisma.ticket.count({ where: { assignedTechId: userId, status: { in: ['EN_DIAGNOSTICO', 'EN_REPARACION', 'PRESUPUESTO_APROBADO'] } } }),
    prisma.ticket.count({ where: { assignedTechId: userId, status: 'EN_PRUEBAS' } }),
    prisma.ticket.count({ where: { assignedTechId: userId, status: 'PENDIENTE_REPUESTOS' } }),
    prisma.timeEntry.aggregate({ where: { userId, startedAt: { gte: new Date(new Date().setHours(0, 0, 0, 0)) }, endedAt: { not: null } }, _sum: { minutes: true } }),
  ]);
  res.json({ assigned, pendingAcceptance, unassigned, inRepair, testing, waitingParts, minutesToday: minutesToday._sum.minutes ?? 0 });
});

workshopRouter.get('/part-requests', requirePermission('tech.work', 'partRequests.manage', 'inventory.view'), async (req, res) => {
  const q = query(req, z.object({ status: z.enum(['SOLICITADO', 'PEDIDO', 'RECIBIDO', 'CANCELADO', 'abiertas']).default('abiertas'), mine: z.enum(['true']).optional() }));
  const where: Prisma.PartRequestWhereInput = {
    status: q.status === 'abiertas' ? { in: ['SOLICITADO', 'PEDIDO'] } : q.status,
    requestedById: q.mine ? req.auth!.user.id : undefined,
  };
  const items = await prisma.partRequest.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    take: 500,
    include: {
      ticket: { select: { id: true, number: true, status: true } },
      product: { select: { id: true, code: true, name: true, stock: true } },
      supplier: { select: { id: true, name: true } },
      requestedBy: { select: { id: true, name: true } },
    },
  });
  res.json(items);
});

workshopRouter.patch('/part-requests/:id', requirePermission('partRequests.manage'), async (req, res) => {
  const id = param(req, 'id');
  const data = body(
    req,
    z.object({
      status: z.enum(['SOLICITADO', 'PEDIDO', 'RECIBIDO', 'CANCELADO']).optional(),
      supplierId: optStr(40),
      productId: optStr(40),
      expectedAt: optDate,
      notes: optStr(2000),
      unitCost: z.coerce.number().min(0).optional(),
      documentRef: optStr(100),
      serials: z.array(z.string().trim().min(1).max(100)).optional(),
    }),
  );
  const pr = await prisma.partRequest.findUnique({ where: { id }, include: { ticket: true } });
  if (!pr) throw notFound('Solicitud');
  if (pr.status === 'RECIBIDO' || pr.status === 'CANCELADO') throw conflict('La solicitud ya está cerrada');
  const { unitCost, documentRef, serials, ...fields } = data;
  const productId = fields.productId ?? pr.productId;

  const updated = await prisma.$transaction(async (tx) => {
    if (fields.status === 'RECIBIDO' && productId) {
      const product = await tx.product.findUniqueOrThrow({ where: { id: productId } });
      if (product.serialTracked) {
        if (!serials || serials.length !== pr.quantity) throw badRequest(`Indique ${pr.quantity} número(s) de serie`);
        await tx.productSerial.createMany({ data: serials.map((s) => ({ productId, serialNumber: s })) });
      }
      await moveStock(tx, {
        productId,
        type: 'ENTRADA',
        quantity: pr.quantity,
        unitCost: unitCost ?? product.purchasePrice.toNumber(),
        reason: `Repuesto recibido para ${pr.ticket.number}`,
        documentRef,
        supplierId: fields.supplierId ?? pr.supplierId,
        serials: serials ?? [],
        userId: req.auth!.user.id,
      });
    }
    return tx.partRequest.update({ where: { id }, data: { ...fields, productId } });
  });
  const statusText = { SOLICITADO: 'solicitado', PEDIDO: 'pedido al proveedor', RECIBIDO: 'recibido', CANCELADO: 'cancelado' };
  if (data.status && data.status !== pr.status) {
    await logActivity(prisma, pr.ticketId, req.auth!.user.id, 'REPUESTO', `Repuesto ${statusText[data.status]}: ${pr.description}`);
    if (data.status === 'RECIBIDO' || data.status === 'PEDIDO') {
      await notifyUsers([pr.requestedById, pr.ticket.assignedTechId], `Repuesto ${statusText[data.status]}`, `${pr.ticket.number}: ${pr.description}`, `/tickets/${pr.ticketId}`);
    }
  }
  await audit(req, { action: 'MODIFICAR', entity: 'PartRequest', entityId: id, summary: `${pr.description} → ${data.status ?? pr.status}` });
  res.json(updated);
});
