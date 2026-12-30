import { Router } from 'express';
import { z } from 'zod';
import { audit, diff } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { body, optStr, param, query, reqStr } from '../../lib/http.js';
import { APPOINTMENT_TYPE_LABELS } from '../../lib/labels.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import { notifyUsers } from '../notifications/service.js';
import type { Prisma } from '../../generated/prisma/client.js';

/** Agenda de técnicos y gestión de citas. */
export const appointmentsRouter = Router();
appointmentsRouter.use(requirePermission('appointments.view'));

appointmentsRouter.get('/', async (req, res) => {
  const q = query(
    req,
    z.object({ from: z.coerce.date(), to: z.coerce.date(), technicianId: z.string().optional(), clientId: z.string().optional(), ticketId: z.string().optional() }),
  );
  if (q.to.getTime() - q.from.getTime() > 100 * 86_400_000) throw badRequest('El rango máximo es de 100 días');
  const where: Prisma.AppointmentWhereInput = {
    startAt: { lt: q.to },
    endAt: { gt: q.from },
    technicianId: q.technicianId === 'none' ? null : q.technicianId,
    clientId: q.clientId,
    ticketId: q.ticketId,
  };
  const items = await prisma.appointment.findMany({
    where,
    orderBy: { startAt: 'asc' },
    include: {
      technician: { select: { id: true, name: true, color: true } },
      client: { select: { id: true, name: true, phone: true } },
      ticket: { select: { id: true, number: true } },
      createdBy: { select: { name: true } },
    },
  });
  res.json(items);
});

const schema = z
  .object({
    title: reqStr(200, 'Indique un título'),
    type: z.enum(['RECEPCION', 'VISITA_DOMICILIO', 'ENTREGA', 'REVISION', 'REUNION', 'OTRO']).default('OTRO'),
    status: z.enum(['PROGRAMADA', 'CONFIRMADA', 'COMPLETADA', 'CANCELADA', 'NO_PRESENTADO']).default('PROGRAMADA'),
    startAt: z.coerce.date(),
    endAt: z.coerce.date(),
    location: optStr(300),
    notes: optStr(3000),
    technicianId: optStr(40),
    clientId: optStr(40),
    ticketId: optStr(40),
    branchId: optStr(40),
    force: z.boolean().default(false),
  })
  .refine((v) => v.endAt > v.startAt, { message: 'La hora de fin debe ser posterior al inicio', path: ['endAt'] });

async function checkOverlap(technicianId: string | null | undefined, startAt: Date, endAt: Date, excludeId?: string) {
  if (!technicianId) return;
  const clash = await prisma.appointment.findFirst({
    where: { technicianId, id: excludeId ? { not: excludeId } : undefined, status: { notIn: ['CANCELADA', 'NO_PRESENTADO'] }, startAt: { lt: endAt }, endAt: { gt: startAt } },
  });
  if (clash) throw conflict(`El técnico ya tiene una cita en ese horario: "${clash.title}"`, { appointmentId: clash.id });
}

appointmentsRouter.post('/', requirePermission('appointments.manage'), async (req, res) => {
  const { force, ...data } = body(req, schema);
  if (!force) await checkOverlap(data.technicianId, data.startAt, data.endAt);
  const a = await prisma.appointment.create({ data: { ...data, branchId: data.branchId ?? req.auth!.user.branchId, createdById: req.auth!.user.id } });
  if (a.technicianId && a.technicianId !== req.auth!.user.id) {
    await notifyUsers([a.technicianId], 'Nueva cita en su agenda', `${APPOINTMENT_TYPE_LABELS[a.type]}: ${a.title} · ${a.startAt.toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })}`, '/agenda');
  }
  if (a.ticketId) {
    await prisma.ticketActivity.create({ data: { ticketId: a.ticketId, userId: req.auth!.user.id, type: 'NOTA', content: `Cita programada: ${a.title} (${a.startAt.toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })})`, isPublic: true } });
  }
  await audit(req, { action: 'CREAR', entity: 'Appointment', entityId: a.id, summary: a.title });
  res.status(201).json(a);
});

appointmentsRouter.patch('/:id', requirePermission('appointments.manage'), async (req, res) => {
  const id = param(req, 'id');
  const before = await prisma.appointment.findUnique({ where: { id } });
  if (!before) throw notFound('Cita');
  const raw = body(req, z.object({}).passthrough());
  const merged = schema.parse({ ...before, ...raw });
  const { force, ...data } = merged;
  if (!force && (raw.startAt || raw.endAt || raw.technicianId)) await checkOverlap(data.technicianId, data.startAt, data.endAt, id);
  const a = await prisma.appointment.update({ where: { id }, data });
  await audit(req, { action: 'MODIFICAR', entity: 'Appointment', entityId: id, changes: diff(before, data) });
  res.json(a);
});

appointmentsRouter.delete('/:id', requirePermission('appointments.manage'), async (req, res) => {
  const id = param(req, 'id');
  await prisma.appointment.delete({ where: { id } });
  await audit(req, { action: 'ELIMINAR', entity: 'Appointment', entityId: id });
  res.json({ ok: true });
});
