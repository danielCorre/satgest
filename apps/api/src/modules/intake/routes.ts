import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { audit, diff } from '../../lib/audit.js';
import { getCompany } from '../../lib/company.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { body, optDate, optEmail, optStr, param, reqStr } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import { intakeLimiter, publicLimiter } from '../../middleware/rate-limit.js';
import { TicketPriority } from '../../generated/prisma/enums.js';
import { findUsableLink, intakeUrl, newIntakeToken, submitIntake } from './service.js';

// ───────────────────────── Gestión de enlaces (personal) ─────────────────────────

export const intakeLinksRouter = Router();
intakeLinksRouter.use(requirePermission('intake.manage'));

const linkSchema = z.object({
  name: reqStr(120),
  welcomeText: optStr(2000),
  branchId: optStr(40),
  assignedTechId: optStr(40),
  defaultPriority: z.enum(Object.values(TicketPriority) as [TicketPriority, ...TicketPriority[]]).default('NORMAL'),
  expiresAt: optDate,
});

const include = {
  branch: { select: { id: true, name: true } },
  assignedTech: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  _count: { select: { tickets: true } },
} as const;

const withUrl = <T extends { token: string }>(l: T) => ({ ...l, url: intakeUrl(l.token) });

async function checkRefs(data: { branchId?: string | null; assignedTechId?: string | null }) {
  if (data.branchId && !(await prisma.branch.findFirst({ where: { id: data.branchId, active: true } }))) throw badRequest('Sucursal no válida');
  if (data.assignedTechId && !(await prisma.user.findFirst({ where: { id: data.assignedTechId, active: true, role: { in: ['TECNICO', 'RESPONSABLE_TECNICO'] } } }))) {
    throw badRequest('Técnico no válido');
  }
}

intakeLinksRouter.get('/', async (_req, res) => {
  const links = await prisma.intakeLink.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'desc' }], include });
  res.json(links.map(withUrl));
});

intakeLinksRouter.post('/', async (req, res) => {
  const data = body(req, linkSchema);
  await checkRefs(data);
  const link = await prisma.intakeLink.create({ data: { ...data, token: newIntakeToken(), createdById: req.auth!.user.id }, include });
  await audit(req, { action: 'CREAR', entity: 'IntakeLink', entityId: link.id, summary: link.name });
  res.status(201).json(withUrl(link));
});

intakeLinksRouter.patch('/:id', async (req, res) => {
  const id = param(req, 'id');
  const data = body(req, linkSchema.partial().extend({ active: z.boolean().optional() }));
  const before = await prisma.intakeLink.findUnique({ where: { id } });
  if (!before) throw notFound('Enlace');
  await checkRefs(data);
  const link = await prisma.intakeLink.update({ where: { id }, data, include });
  await audit(req, { action: 'MODIFICAR', entity: 'IntakeLink', entityId: id, summary: link.name, changes: diff(before, data) });
  res.json(withUrl(link));
});

/** Cambia la dirección del enlace: la anterior deja de funcionar (p. ej. si se ha difundido por error). */
intakeLinksRouter.post('/:id/regenerate', async (req, res) => {
  const id = param(req, 'id');
  const before = await prisma.intakeLink.findUnique({ where: { id } });
  if (!before) throw notFound('Enlace');
  const link = await prisma.intakeLink.update({ where: { id }, data: { token: newIntakeToken() }, include });
  await audit(req, { action: 'REGENERAR_ENLACE', entity: 'IntakeLink', entityId: id, summary: link.name });
  res.json(withUrl(link));
});

intakeLinksRouter.delete('/:id', async (req, res) => {
  const id = param(req, 'id');
  const link = await prisma.intakeLink.findUnique({ where: { id } });
  if (!link) throw notFound('Enlace');
  // Los tickets creados se conservan: solo pierden la referencia al enlace (ON DELETE SET NULL).
  await prisma.intakeLink.delete({ where: { id } });
  await audit(req, { action: 'ELIMINAR', entity: 'IntakeLink', entityId: id, summary: link.name });
  res.json({ ok: true });
});

/** Código QR del enlace, para imprimirlo en carteles o en el mostrador. */
intakeLinksRouter.get('/:id/qr.svg', async (req, res) => {
  const link = await prisma.intakeLink.findUnique({ where: { id: param(req, 'id') } });
  if (!link) throw notFound('Enlace');
  const svg = await QRCode.toString(intakeUrl(link.token), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Content-Disposition', `inline; filename="qr-entrada.svg"`);
  res.send(svg);
});

// ───────────────────────── Formulario público ─────────────────────────

export const publicIntakeRouter = Router();

publicIntakeRouter.get('/:token', publicLimiter, async (req, res) => {
  const link = await findUsableLink(param(req, 'token'));
  const [company, categories] = await Promise.all([
    getCompany(),
    prisma.deviceCategory.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true } }),
  ]);
  res.json({ name: link.name, welcomeText: link.welcomeText, companyName: company.name, privacyNotice: company.privacyNotice, categories });
});

const submissionSchema = z.object({
  name: reqStr(150, 'Indique su nombre'),
  phone: z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().regex(/^[+\d][\d\s().-]{5,24}$/, 'Teléfono no válido')),
  email: optEmail,
  categoryId: reqStr(40, 'Seleccione el tipo de equipo'),
  brand: reqStr(80, 'Indique la marca'),
  model: optStr(120),
  serialNumber: optStr(100),
  problemDescription: z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().min(10, 'Describa el problema (al menos 10 caracteres)').max(5000)),
  accessories: optStr(500),
  acceptPrivacy: z.literal(true, { message: 'Debe aceptar la información sobre protección de datos' }),
  // Campo trampa: invisible para las personas; si llega relleno, el envío es automático.
  website: z.string().max(200).optional(),
});

publicIntakeRouter.post('/:token', intakeLimiter, async (req, res) => {
  const link = await findUsableLink(param(req, 'token'));
  const { acceptPrivacy, website, ...data } = body(req, submissionSchema);
  void acceptPrivacy;
  if (website) throw badRequest('No se pudo enviar la solicitud');
  res.status(201).json(await submitIntake(req, link, data));
});
