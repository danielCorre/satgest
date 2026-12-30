import type { Request } from 'express';
import { env } from '../../config/env.js';
import { audit } from '../../lib/audit.js';
import { getCompany } from '../../lib/company.js';
import { randomCode, randomToken } from '../../lib/crypto.js';
import { HttpError, badRequest } from '../../lib/errors.js';
import { nextClientCode, nextTicketNumber } from '../../lib/numbering.js';
import { prisma } from '../../lib/prisma.js';
import type { IntakeLink } from '../../generated/prisma/client.js';
import { notifyClient, notifyRoles, notifyUsers } from '../notifications/service.js';
import { logActivity } from '../tickets/service.js';

/** Dirección pública del formulario de un enlace (en la web de la aplicación). */
export const intakeUrl = (token: string) => `${env.APP_URL.replace(/\/$/, '')}/entrada/${token}`;

export const newIntakeToken = () => randomToken(18);

/** Enlace utilizable: existe, está activo y no ha caducado. Si no, 404 sin dar más detalles. */
export async function findUsableLink(token: string) {
  const link = await prisma.intakeLink.findUnique({ where: { token } });
  if (!link || !link.active || (link.expiresAt && link.expiresAt < new Date())) {
    throw new HttpError(404, 'Este enlace de entrada no existe, ha caducado o ya no está activo.', 'NOT_FOUND');
  }
  return link;
}

const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '');

export interface IntakeInput {
  name: string;
  phone: string;
  email?: string | null;
  categoryId: string;
  brand: string;
  model?: string | null;
  serialNumber?: string | null;
  problemDescription: string;
  accessories?: string | null;
}

/**
 * Crea el ticket de una solicitud enviada desde el formulario público.
 * El cliente se reutiliza solo si coinciden a la vez el correo y el teléfono de una ficha existente;
 * si no, se da de alta uno nuevo (así nadie puede añadir solicitudes a la ficha de otra persona
 * conociendo solo uno de los dos datos).
 */
export async function submitIntake(req: Request, link: IntakeLink, input: IntakeInput) {
  const company = await getCompany();
  const category = await prisma.deviceCategory.findFirst({ where: { id: input.categoryId, active: true } });
  if (!category) throw badRequest('Seleccione el tipo de equipo', { fields: { categoryId: 'Seleccione el tipo de equipo' } });

  let existing = null;
  if (input.email) {
    const candidates = await prisma.client.findMany({ where: { email: input.email, anonymizedAt: null, active: true }, take: 20 });
    existing = candidates.find((c) => digits(c.phone) === digits(input.phone) || digits(c.phone2) === digits(input.phone)) ?? null;
  }

  const ticket = await prisma.$transaction(async (tx) => {
    const client =
      existing ??
      (await tx.client.create({
        data: {
          code: await nextClientCode(tx),
          name: input.name,
          email: input.email ?? null,
          phone: input.phone,
          preferredChannel: input.email ? 'EMAIL' : 'NINGUNO',
          privacyAcceptedAt: new Date(),
          branchId: link.branchId,
          notes: `Alta desde el formulario web «${link.name}».`,
        },
      }));
    if (existing && !existing.privacyAcceptedAt) await tx.client.update({ where: { id: existing.id }, data: { privacyAcceptedAt: new Date() } });

    const device = await tx.device.create({
      data: {
        clientId: client.id,
        categoryId: category.id,
        brand: input.brand,
        model: input.model || 'No indicado',
        serialNumber: input.serialNumber ?? null,
        accessories: input.accessories ?? null,
      },
    });

    const t = await tx.ticket.create({
      data: {
        number: await nextTicketNumber(tx),
        clientId: client.id,
        deviceId: device.id,
        branchId: link.branchId,
        assignedTechId: link.assignedTechId,
        // El ticket queda a nombre de quien creó el enlace; el origen se guarda en intakeLinkId.
        createdById: link.createdById,
        intakeLinkId: link.id,
        priority: link.defaultPriority,
        problemDescription: input.problemDescription,
        accessoriesReceived: input.accessories ?? null,
        estimatedDate: new Date(Date.now() + company.defaultRepairDays * 86_400_000),
        trackingCode: randomCode(8),
      },
    });
    await tx.ticketStatusHistory.create({ data: { ticketId: t.id, fromStatus: null, toStatus: 'RECIBIDO', userId: null, comment: `Solicitud recibida desde el formulario web «${link.name}»` } });
    await logActivity(tx, t.id, null, 'SISTEMA', 'Solicitud recibida desde el formulario web. El equipo aún no se ha entregado en el servicio técnico.', { isPublic: true });
    await tx.intakeLink.update({ where: { id: link.id }, data: { lastUsedAt: new Date() } });
    return { ...t, clientName: client.name, deviceLabel: `${device.brand} ${device.model}` };
  });

  await audit(req, { action: 'CREAR_DESDE_FORMULARIO', entity: 'Ticket', entityId: ticket.id, summary: `${ticket.number} · enlace «${link.name}»` });
  const text = `${ticket.number} · ${ticket.clientName} · ${ticket.deviceLabel}`;
  const href = `/tickets/${ticket.id}`;
  await notifyRoles(['ADMIN', 'RECEPCION', 'RESPONSABLE_TECNICO'], 'Nueva solicitud desde el formulario web', text, href);
  const extra = [link.createdById, link.assignedTechId].filter((id): id is string => !!id);
  const staffIds = (await prisma.user.findMany({ where: { id: { in: extra }, active: true, role: { notIn: ['ADMIN', 'RECEPCION', 'RESPONSABLE_TECNICO'] } }, select: { id: true } })).map((u) => u.id);
  if (staffIds.length) await notifyUsers(staffIds, link.assignedTechId ? 'Nuevo trabajo asignado (formulario web)' : 'Nueva solicitud desde tu enlace', text, href);
  if (input.email) await notifyClient('SOLICITUD_RECIBIDA', { clientId: ticket.clientId, ticketId: ticket.id });

  return { number: ticket.number, trackingCode: ticket.trackingCode };
}
