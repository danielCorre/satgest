import { notFound } from '../../lib/errors.js';
import { TICKET_STATUS_LABELS } from '../../lib/labels.js';
import { prisma } from '../../lib/prisma.js';
import { notifyRoles, notifyUsers } from '../notifications/service.js';

/**
 * Vista de un ticket para el cliente: solo información pública
 * (sin notas internas, costes, códigos de acceso ni datos del personal más allá del nombre).
 */
export async function publicTicketView(ticketId: string) {
  const t = await prisma.ticket.findUnique({
    where: { id: ticketId },
    include: {
      device: { include: { category: true } },
      statusHistory: { orderBy: { createdAt: 'asc' } },
      activities: { where: { isPublic: true }, orderBy: { createdAt: 'desc' } },
      attachments: { where: { isPublic: true }, orderBy: { createdAt: 'desc' } },
      quotes: {
        where: { status: { not: 'BORRADOR' } },
        orderBy: { createdAt: 'desc' },
        include: { lines: { orderBy: { position: 'asc' } } },
      },
      invoices: { where: { status: { not: 'BORRADOR' } }, orderBy: { issueDate: 'desc' } },
      messages: { orderBy: { createdAt: 'asc' }, include: { author: { select: { name: true } } } },
      warranty: true,
      technicalReport: { select: { diagnosis: true, solution: true, recommendations: true, finalResult: true } },
    },
  });
  if (!t) throw notFound('Ticket');
  return {
    id: t.id,
    number: t.number,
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
    device: { id: t.device.id, category: t.device.category.name, brand: t.device.brand, model: t.device.model, serialNumber: t.device.serialNumber },
    report: t.status === 'ENTREGADO' || t.status === 'PENDIENTE_RECOGIDA' || t.status === 'REPARADO' ? t.technicalReport : t.technicalReport ? { diagnosis: t.technicalReport.diagnosis, solution: null, recommendations: null, finalResult: null } : null,
    history: t.statusHistory.map((h) => ({ status: h.toStatus, label: TICKET_STATUS_LABELS[h.toStatus], at: h.createdAt })),
    activities: t.activities.map((a) => ({ id: a.id, type: a.type, content: a.content, at: a.createdAt })),
    attachments: t.attachments.map((a) => ({ id: a.id, kind: a.kind, filename: a.filename, mimeType: a.mimeType, caption: a.caption })),
    quotes: t.quotes.map((q) => ({
      id: q.id,
      number: q.number,
      status: q.status,
      issueDate: q.issueDate,
      validUntil: q.validUntil,
      taxBase: q.taxBase,
      taxTotal: q.taxTotal,
      total: q.total,
      notes: q.notes,
      decidedAt: q.decidedAt,
      decisionName: q.decisionName,
      lines: q.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitPrice: l.unitPrice, discountPct: l.discountPct, taxRate: l.taxRate, lineBase: l.lineBase })),
    })),
    invoices: t.invoices.map((i) => ({ id: i.id, number: i.number, type: i.type, issueDate: i.issueDate, total: i.total, paymentStatus: i.paymentStatus, dueDate: i.dueDate })),
    messages: t.messages.map((m) => ({ id: m.id, fromClient: m.fromClient, body: m.body, at: m.createdAt, author: m.fromClient ? null : (m.author?.name ?? 'Servicio técnico') })),
    warranty: t.warranty ? { startDate: t.warranty.startDate, endDate: t.warranty.endDate, status: t.warranty.status, terms: t.warranty.terms } : null,
  };
}

/** Mensaje enviado por el cliente desde el portal o la consulta pública. */
export async function clientMessage(ticketId: string, body: string, authorId: string | null) {
  const ticket = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } });
  const msg = await prisma.ticketMessage.create({ data: { ticketId, authorId, fromClient: true, body } });
  await prisma.ticketActivity.create({ data: { ticketId, userId: authorId, type: 'MENSAJE', content: 'Nuevo mensaje del cliente', isPublic: false } });
  const link = `/tickets/${ticketId}`;
  if (ticket.assignedTechId) await notifyUsers([ticket.assignedTechId], `Mensaje del cliente · ${ticket.number}`, body.slice(0, 140), link);
  await notifyRoles(['RECEPCION'], `Mensaje del cliente · ${ticket.number}`, body.slice(0, 140), link);
  return msg;
}
