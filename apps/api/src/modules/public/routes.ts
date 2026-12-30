import { Router, type Request } from 'express';
import { z } from 'zod';
import { audit } from '../../lib/audit.js';
import { getCompany } from '../../lib/company.js';
import { safeEqual } from '../../lib/crypto.js';
import { HttpError, badRequest, notFound } from '../../lib/errors.js';
import { sendPdf } from '../../lib/export.js';
import { body, clientIp, optStr, param, query, reqStr, userAgent } from '../../lib/http.js';
import { renderQuotePdf } from '../../lib/pdf/quote.js';
import { prisma } from '../../lib/prisma.js';
import { storage } from '../../lib/storage/index.js';
import { publicLimiter } from '../../middleware/rate-limit.js';
import { clientMessage, publicTicketView } from '../portal/service.js';
import { decideQuote, markQuoteViewed } from '../quotes/service.js';

/** Endpoints sin sesión: datos públicos de la empresa y consulta de tickets con código. */
export const publicRouter = Router();

publicRouter.get('/company', async (_req, res) => {
  const c = await getCompany();
  res.json({
    name: c.name,
    legalName: c.legalName,
    phone: c.phone,
    email: c.email,
    website: c.website,
    address: [c.address, c.postalCode, c.city, c.province].filter(Boolean).join(', '),
    hasLogo: Boolean(c.logoFileId),
    privacyNotice: c.privacyNotice,
  });
});

publicRouter.get('/logo', async (_req, res) => {
  const c = await getCompany();
  if (!c.logoFileId) throw notFound('Logotipo');
  const att = await prisma.attachment.findUnique({ where: { id: c.logoFileId } });
  if (!att) throw notFound('Logotipo');
  res.setHeader('Content-Type', att.mimeType);
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(await storage.get(att.storageKey));
});

const credentials = z.object({
  number: z.string().trim().toUpperCase().min(5).max(30),
  code: z.string().trim().toUpperCase().min(4).max(20),
});

/** Comprueba número + código de seguimiento (comparación en tiempo constante). */
async function findTracked(number: string, code: string) {
  const t = await prisma.ticket.findUnique({ where: { number }, select: { id: true, trackingCode: true, clientId: true, client: { select: { anonymizedAt: true } } } });
  if (!t || t.client.anonymizedAt || !safeEqual(t.trackingCode, code)) {
    throw new HttpError(404, 'No existe ningún ticket con ese número y código. Revise los datos de su resguardo.', 'NOT_FOUND');
  }
  return t;
}

publicRouter.post('/track', publicLimiter, async (req, res) => {
  const { number, code } = body(req, credentials);
  const t = await findTracked(number, code);
  res.json(await publicTicketView(t.id));
});

publicRouter.get('/track/quotes/:quoteId/pdf', publicLimiter, async (req, res) => {
  const { number, code } = query(req, credentials);
  const t = await findTracked(number, code);
  const q = await prisma.quote.findFirst({ where: { id: param(req, 'quoteId'), ticketId: t.id, status: { not: 'BORRADOR' } } });
  if (!q) throw notFound('Presupuesto');
  await markQuoteViewed(q, { ip: clientIp(req), userAgent: userAgent(req), channel: 'ENLACE_PUBLICO' });
  const { buffer, filename } = await renderQuotePdf(q.id);
  sendPdf(res, buffer, filename, !req.query.download);
});

publicRouter.post('/track/quotes/:quoteId/viewed', publicLimiter, async (req, res) => {
  const { number, code } = body(req, credentials);
  const t = await findTracked(number, code);
  const q = await prisma.quote.findFirst({ where: { id: param(req, 'quoteId'), ticketId: t.id } });
  if (q) await markQuoteViewed(q, { ip: clientIp(req), userAgent: userAgent(req), channel: 'ENLACE_PUBLICO' });
  res.json({ ok: true });
});

publicRouter.post('/track/quotes/:quoteId/decision', publicLimiter, async (req: Request, res) => {
  const data = body(
    req,
    credentials.extend({
      decision: z.enum(['APROBADO', 'RECHAZADO']),
      name: reqStr(150, 'Indique su nombre'),
      comment: optStr(2000),
      accept: z.boolean(),
    }),
  );
  const t = await findTracked(data.number, data.code);
  const q = await prisma.quote.findFirst({ where: { id: param(req, 'quoteId'), ticketId: t.id } });
  if (!q) throw notFound('Presupuesto');
  if (data.decision === 'APROBADO' && !data.accept) throw badRequest('Debe aceptar las condiciones del presupuesto');
  const updated = await decideQuote(q, {
    decision: data.decision,
    channel: 'ENLACE_PUBLICO',
    name: data.name,
    comment: data.comment,
    ip: clientIp(req),
    userAgent: userAgent(req),
    actor: { id: null, role: 'CLIENTE' },
  });
  await audit(req, { action: data.decision === 'APROBADO' ? 'APROBAR' : 'RECHAZAR', entity: 'Quote', entityId: q.id, summary: `${q.number} · enlace público · ${data.name}` });
  res.json({ id: updated.id, status: updated.status, decidedAt: updated.decidedAt });
});

publicRouter.post('/track/messages', publicLimiter, async (req, res) => {
  const data = body(req, credentials.extend({ body: reqStr(3000, 'Escriba su mensaje') }));
  const t = await findTracked(data.number, data.code);
  res.status(201).json(await clientMessage(t.id, data.body, null));
});
