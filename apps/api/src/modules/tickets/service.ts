import type { Request } from 'express';
import { getCompany } from '../../lib/company.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { TICKET_STATUS_LABELS } from '../../lib/labels.js';
import { prisma, type Tx } from '../../lib/prisma.js';
import { can } from '../../middleware/auth.js';
import { notifyClient, notifyRoles, notifyUsers } from '../notifications/service.js';
import { applyTransition } from './status-machine.js';
import type { NotificationEvent, TicketStatus } from '../../generated/prisma/enums.js';
import type { Prisma, Ticket } from '../../generated/prisma/client.js';

/** Restricción de visibilidad: los técnicos ven sus tickets y los no asignados. */
export function ticketScope(req: Request): Prisma.TicketWhereInput {
  if (can(req, 'tickets.viewAll')) return {};
  return { OR: [{ assignedTechId: req.auth!.user.id }, { assignedTechId: null }] };
}

/** Carga el ticket comprobando que el usuario puede verlo. */
export async function getTicketForUser(req: Request, id: string): Promise<Ticket> {
  const ticket = await prisma.ticket.findFirst({ where: { AND: [{ id }, ticketScope(req)] } });
  if (!ticket) {
    const exists = await prisma.ticket.count({ where: { id } });
    throw exists ? forbidden('Este ticket está asignado a otro técnico') : notFound('Ticket');
  }
  return ticket;
}

/** El trabajo técnico solo lo realiza el técnico asignado (o responsables/administración). */
export function assertCanWork(req: Request, ticket: Ticket) {
  if (!can(req, 'tech.work')) throw forbidden();
  const user = req.auth!.user;
  if (user.role === 'TECNICO' && ticket.assignedTechId !== user.id) {
    throw forbidden(ticket.assignedTechId ? 'El ticket está asignado a otro técnico' : 'Acepte el trabajo antes de registrar actuaciones');
  }
  if (ticket.status === 'ENTREGADO') throw forbidden('El ticket está cerrado (equipo entregado)');
}

export async function logActivity(
  tx: Tx | typeof prisma,
  ticketId: string,
  userId: string | null,
  type: Prisma.TicketActivityCreateInput['type'],
  content: string,
  opts: { isPublic?: boolean; meta?: Prisma.InputJsonValue } = {},
) {
  return tx.ticketActivity.create({ data: { ticketId, userId, type, content, isPublic: opts.isPublic ?? false, meta: opts.meta } });
}

/** Efectos posteriores al commit: avisos al cliente y al personal. */
export async function afterTransition(ticket: Ticket, events: NotificationEvent[], actorId: string, notifyCustomer = true) {
  if (notifyCustomer) {
    for (const event of events) await notifyClient(event, { clientId: ticket.clientId, ticketId: ticket.id });
  }
  const link = `/tickets/${ticket.id}`;
  const label = `${ticket.number}: ${TICKET_STATUS_LABELS[ticket.status]}`;
  if (ticket.status === 'REPARADO') {
    const company = await getCompany();
    if (company.requireQualityControl) await notifyRoles(['RESPONSABLE_TECNICO'], 'Reparación pendiente de control de calidad', label, link, actorId);
  }
  if (ticket.status === 'PENDIENTE_RECOGIDA') await notifyRoles(['RECEPCION'], 'Equipo listo para entregar', label, link, actorId);
  if (ticket.status === 'PENDIENTE_REPUESTOS') await notifyRoles(['RESPONSABLE_TECNICO'], 'Ticket a la espera de repuestos', label, link, actorId);
  if (['PRESUPUESTO_APROBADO', 'EN_REPARACION'].includes(ticket.status) && ticket.assignedTechId && ticket.assignedTechId !== actorId) {
    await notifyUsers([ticket.assignedTechId], ticket.status === 'PRESUPUESTO_APROBADO' ? 'Presupuesto aprobado: puede iniciar la reparación' : 'Ticket devuelto a reparación', label, link);
  }
}

/** Cambio de estado completo (transacción + efectos), usado por rutas y otros módulos. */
export async function changeStatus(
  req: Request,
  ticket: Ticket,
  to: TicketStatus,
  opts: { comment?: string | null; via?: 'delivery' | 'qc'; system?: boolean; notify?: boolean; extra?: Partial<Ticket> } = {},
) {
  const company = await getCompany();
  const user = req.auth!.user;
  const result = await prisma.$transaction((tx) =>
    applyTransition(tx, ticket, to, user, { ...opts, requireQualityControl: company.requireQualityControl }),
  );
  await afterTransition(result.ticket, result.events, user.id, opts.notify ?? true);
  return result.ticket;
}
