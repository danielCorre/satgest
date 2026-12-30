import { Router } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { deleteAttachment } from '../../lib/files.js';
import { body, optStr, param } from '../../lib/http.js';
import { STAFF_ROLES } from '../../lib/permissions.js';
import { prisma } from '../../lib/prisma.js';
import { storage } from '../../lib/storage/index.js';
import { can } from '../../middleware/auth.js';

export const filesRouter = Router();

/**
 * Descarga protegida de archivos:
 *  - personal: cualquier adjunto,
 *  - clientes: solo adjuntos marcados como visibles de sus propios tickets/equipos.
 */
filesRouter.get('/:id', async (req, res) => {
  const att = await prisma.attachment.findUnique({
    where: { id: param(req, 'id') },
    include: { ticket: { select: { clientId: true } }, device: { select: { clientId: true } } },
  });
  if (!att) throw notFound('Archivo');
  const user = req.auth!.user;
  if (!STAFF_ROLES.includes(user.role)) {
    const owner = att.ticket?.clientId ?? att.device?.clientId;
    if (!att.isPublic || !owner || owner !== user.clientId) throw forbidden();
  }
  const data = await storage.get(att.storageKey);
  res.setHeader('Content-Type', att.mimeType);
  res.setHeader('Content-Length', String(data.length));
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const disposition = req.query.download ? 'attachment' : 'inline';
  res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(att.filename)}"`);
  res.send(data);
});

filesRouter.patch('/:id', async (req, res) => {
  if (!can(req, 'tickets.update') && !can(req, 'tech.work') && !can(req, 'devices.update')) throw forbidden();
  const data = body(req, z.object({ caption: optStr(250), isPublic: z.boolean().optional() }));
  const att = await prisma.attachment.update({ where: { id: param(req, 'id') }, data });
  res.json(att);
});

filesRouter.delete('/:id', async (req, res) => {
  if (!can(req, 'tickets.update') && !can(req, 'tech.work') && !can(req, 'devices.update')) throw forbidden();
  const att = await prisma.attachment.findUnique({ where: { id: param(req, 'id') } });
  if (!att) throw notFound('Archivo');
  if (att.kind === 'FIRMA_ENTREGA' || att.kind === 'FIRMA_RECEPCION' || att.kind === 'LOGO') {
    throw badRequest('Las firmas y el logotipo no pueden eliminarse desde aquí');
  }
  await deleteAttachment(att.id);
  await audit(req, { action: 'ELIMINAR_ARCHIVO', entity: att.ticketId ? 'Ticket' : 'Device', entityId: att.ticketId ?? att.deviceId, summary: att.filename });
  res.json({ ok: true });
});
