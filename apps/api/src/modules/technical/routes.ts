import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { body, optDate, optStr, param, reqStr } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { can, requirePermission } from '../../middleware/auth.js';
import { assertCanWork, changeStatus, getTicketForUser, logActivity } from '../tickets/service.js';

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
  const { description } = body(req, z.object({ description: optStr(500) }));
  const entry = await prisma.timeEntry.findFirst({ where: { ticketId: ticket.id, userId: req.auth!.user.id, endedAt: null } });
  if (!entry) throw conflict('No hay ningún cronómetro en marcha para este ticket');
  const now = new Date();
  const minutes = Math.max(1, Math.round((now.getTime() - entry.startedAt.getTime()) / 60000));
  const updated = await prisma.timeEntry.update({ where: { id: entry.id }, data: { endedAt: now, minutes, description } });
  await logActivity(prisma, ticket.id, req.auth!.user.id, 'TIEMPO', `Tiempo registrado: ${Math.floor(minutes / 60)} h ${minutes % 60} min${description ? ` · ${description}` : ''}`);
  res.json(updated);
});

technicalRouter.post('/:id/time', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const data = body(
    req,
    z.object({ startedAt: optDate, minutes: z.coerce.number().int().min(1).max(24 * 60), description: optStr(500) }),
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
      description: reqStr(300),
      quantity: z.coerce.number().int().min(1).max(10000),
      // Precio orientativo para proponer las líneas del presupuesto (opcional).
      unitPrice: z.coerce.number().min(0).max(1_000_000).optional(),
    }),
  );
  const user = req.auth!.user;
  const material = await prisma.$transaction(async (tx) => {
    const m = await tx.ticketMaterial.create({
      data: { ticketId: ticket.id, description: data.description, quantity: data.quantity, unitPrice: data.unitPrice ?? 0, addedById: user.id },
    });
    await logActivity(tx, ticket.id, user.id, 'MATERIAL', `Material añadido: ${data.quantity} × ${m.description}`);
    return m;
  });
  res.status(201).json(material);
});

technicalRouter.delete('/:id/materials/:materialId', async (req, res) => {
  const ticket = await getTicketForUser(req, param(req, 'id'));
  assertCanWork(req, ticket);
  const material = await prisma.ticketMaterial.findFirst({ where: { id: param(req, 'materialId'), ticketId: ticket.id } });
  if (!material) throw notFound('Material');
  await prisma.$transaction(async (tx) => {
    await tx.ticketMaterial.delete({ where: { id: material.id } });
    await logActivity(tx, ticket.id, req.auth!.user.id, 'MATERIAL', `Material retirado: ${material.quantity} × ${material.description}`);
  });
  res.json({ ok: true });
});

/** Espacio de trabajo del técnico: cronómetro activo y cola de trabajo. */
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

