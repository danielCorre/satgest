import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { audit, diff } from '../../lib/audit.js';
import { getCompany, invalidateCompanyCache } from '../../lib/company.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { deleteAttachment, saveFile, upload } from '../../lib/files.js';
import { body, optEmail, optStr, param, reqStr } from '../../lib/http.js';
import { sendMail, verifySmtp } from '../../lib/mailer.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission, requireStaff } from '../../middleware/auth.js';
import { EVENT_LABELS, TEMPLATE_VARIABLES } from '../notifications/service.js';
import { DEFAULT_TEMPLATES } from '../notifications/default-templates.js';

export const settingsRouter = Router();
settingsRouter.use(requireStaff);

// ── Empresa ──

settingsRouter.get('/company', async (_req, res) => {
  res.json(await getCompany());
});

const companySchema = z.object({
  name: reqStr(150),
  legalName: reqStr(200),
  taxId: reqStr(20),
  address: optStr(250),
  postalCode: optStr(10),
  city: optStr(100),
  province: optStr(100),
  country: reqStr(60),
  phone: optStr(30),
  email: optEmail,
  website: optStr(200),
  iban: optStr(40),
  defaultTaxRate: z.coerce.number().min(0).max(100),
  hourlyRate: z.coerce.number().min(0).max(10000),
  quoteValidityDays: z.coerce.number().int().min(1).max(365),
  warrantyDays: z.coerce.number().int().min(0).max(3650),
  paymentTermsDays: z.coerce.number().int().min(0).max(365),
  defaultRepairDays: z.coerce.number().int().min(1).max(365),
  invoiceSeries: z.string().trim().regex(/^[A-Z0-9]{1,5}$/, 'Serie: 1-5 letras mayúsculas o números'),
  simplifiedSeries: z.string().trim().regex(/^[A-Z0-9]{1,5}$/),
  rectificativeSeries: z.string().trim().regex(/^[A-Z0-9]{1,5}$/),
  verifactuEnabled: z.boolean(),
  accessCodeRetentionDays: z.coerce.number().int().min(0).max(365),
  requireQualityControl: z.boolean(),
  labelWidthMm: z.coerce.number().int().min(25).max(150),
  labelHeightMm: z.coerce.number().int().min(15).max(150),
  receptionConditions: z.string().max(10000),
  quoteConditions: z.string().max(10000),
  deliveryConditions: z.string().max(10000),
  invoiceFooter: optStr(2000),
  privacyNotice: z.string().max(10000),
  notifyByEmail: z.boolean(),
  notifyByWhatsapp: z.boolean(),
  backupAutoEnabled: z.boolean(),
  backupHour: z.coerce.number().int().min(0).max(23),
  backupRetention: z.coerce.number().int().min(1).max(365),
});

settingsRouter.patch('/company', requirePermission('settings.manage'), async (req, res) => {
  const data = body(req, companySchema.partial());
  const series = [data.invoiceSeries, data.simplifiedSeries, data.rectificativeSeries].filter(Boolean);
  if (new Set(series).size !== series.length) throw badRequest('Las series de facturación deben ser distintas entre sí');
  const before = await getCompany();
  const updated = await prisma.companySettings.update({ where: { id: 1 }, data });
  invalidateCompanyCache();
  await audit(req, { action: 'MODIFICAR', entity: 'CompanySettings', entityId: '1', changes: diff(before, data) });
  res.json(updated);
});

settingsRouter.post('/company/logo', requirePermission('settings.manage'), upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('Seleccione un archivo de imagen');
  const company = await getCompany();
  const att = await saveFile(req.file, { kind: 'LOGO', imagesOnly: true, uploadedById: req.auth!.user.id });
  await prisma.companySettings.update({ where: { id: 1 }, data: { logoFileId: att.id } });
  if (company.logoFileId) await deleteAttachment(company.logoFileId).catch(() => undefined);
  invalidateCompanyCache();
  await audit(req, { action: 'MODIFICAR', entity: 'CompanySettings', summary: 'Logotipo actualizado' });
  res.json({ logoFileId: att.id });
});

settingsRouter.delete('/company/logo', requirePermission('settings.manage'), async (req, res) => {
  const company = await getCompany();
  if (company.logoFileId) {
    await prisma.companySettings.update({ where: { id: 1 }, data: { logoFileId: null } });
    await deleteAttachment(company.logoFileId).catch(() => undefined);
    invalidateCompanyCache();
  }
  res.json({ ok: true });
});

// ── Tipos de IVA ──

settingsRouter.get('/tax-rates', async (_req, res) => {
  res.json(await prisma.taxRate.findMany({ orderBy: { rate: 'desc' } }));
});

const taxSchema = z.object({ name: reqStr(60), rate: z.coerce.number().min(0).max(100), isDefault: z.boolean().default(false), active: z.boolean().default(true) });

settingsRouter.post('/tax-rates', requirePermission('settings.manage'), async (req, res) => {
  const data = body(req, taxSchema);
  const rate = await prisma.$transaction(async (tx) => {
    if (data.isDefault) await tx.taxRate.updateMany({ data: { isDefault: false } });
    return tx.taxRate.create({ data });
  });
  if (data.isDefault) await prisma.companySettings.update({ where: { id: 1 }, data: { defaultTaxRate: data.rate } });
  invalidateCompanyCache();
  await audit(req, { action: 'CREAR', entity: 'TaxRate', entityId: rate.id, summary: `${rate.name} ${data.rate}%` });
  res.status(201).json(rate);
});

settingsRouter.patch('/tax-rates/:id', requirePermission('settings.manage'), async (req, res) => {
  const id = param(req, 'id');
  const data = body(req, taxSchema.partial());
  const rate = await prisma.$transaction(async (tx) => {
    if (data.isDefault) await tx.taxRate.updateMany({ data: { isDefault: false } });
    return tx.taxRate.update({ where: { id }, data });
  });
  if (rate.isDefault) await prisma.companySettings.update({ where: { id: 1 }, data: { defaultTaxRate: rate.rate } });
  invalidateCompanyCache();
  await audit(req, { action: 'MODIFICAR', entity: 'TaxRate', entityId: id, changes: data });
  res.json(rate);
});

// ── Categorías de dispositivos ──

settingsRouter.get('/device-categories', async (_req, res) => {
  res.json(await prisma.deviceCategory.findMany({ orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { _count: { select: { devices: true } } } }));
});

const categorySchema = z.object({ name: reqStr(80), sortOrder: z.coerce.number().int().default(0), active: z.boolean().default(true) });

settingsRouter.post('/device-categories', requirePermission('settings.manage'), async (req, res) => {
  const cat = await prisma.deviceCategory.create({ data: body(req, categorySchema) });
  await audit(req, { action: 'CREAR', entity: 'DeviceCategory', entityId: cat.id, summary: cat.name });
  res.status(201).json(cat);
});

settingsRouter.patch('/device-categories/:id', requirePermission('settings.manage'), async (req, res) => {
  const cat = await prisma.deviceCategory.update({ where: { id: param(req, 'id') }, data: body(req, categorySchema.partial()) });
  await audit(req, { action: 'MODIFICAR', entity: 'DeviceCategory', entityId: cat.id, summary: cat.name });
  res.json(cat);
});

settingsRouter.delete('/device-categories/:id', requirePermission('settings.manage'), async (req, res) => {
  const id = param(req, 'id');
  const used = await prisma.device.count({ where: { categoryId: id } });
  if (used) throw conflict(`La categoría tiene ${used} equipos asociados. Desactívela en lugar de eliminarla.`);
  await prisma.deviceCategory.delete({ where: { id } });
  await audit(req, { action: 'ELIMINAR', entity: 'DeviceCategory', entityId: id });
  res.json({ ok: true });
});

// ── Sucursales y departamentos ──

settingsRouter.get('/branches', async (_req, res) => {
  res.json(await prisma.branch.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { users: true, tickets: true } } } }));
});

const branchSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,10}$/, 'Código: letras, números o guiones (máx. 10)'),
  name: reqStr(120),
  address: optStr(250),
  city: optStr(100),
  phone: optStr(30),
  email: optEmail,
  active: z.boolean().default(true),
});

settingsRouter.post('/branches', requirePermission('settings.manage'), async (req, res) => {
  const b = await prisma.branch.create({ data: body(req, branchSchema) });
  await audit(req, { action: 'CREAR', entity: 'Branch', entityId: b.id, summary: b.name });
  res.status(201).json(b);
});

settingsRouter.patch('/branches/:id', requirePermission('settings.manage'), async (req, res) => {
  const b = await prisma.branch.update({ where: { id: param(req, 'id') }, data: body(req, branchSchema.partial()) });
  await audit(req, { action: 'MODIFICAR', entity: 'Branch', entityId: b.id, summary: b.name });
  res.json(b);
});

settingsRouter.get('/departments', async (_req, res) => {
  res.json(await prisma.department.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { users: true, tickets: true } } } }));
});

const deptSchema = z.object({ name: reqStr(100), description: optStr(300), active: z.boolean().default(true) });

settingsRouter.post('/departments', requirePermission('settings.manage'), async (req, res) => {
  const d = await prisma.department.create({ data: body(req, deptSchema) });
  await audit(req, { action: 'CREAR', entity: 'Department', entityId: d.id, summary: d.name });
  res.status(201).json(d);
});

settingsRouter.patch('/departments/:id', requirePermission('settings.manage'), async (req, res) => {
  const d = await prisma.department.update({ where: { id: param(req, 'id') }, data: body(req, deptSchema.partial()) });
  await audit(req, { action: 'MODIFICAR', entity: 'Department', entityId: d.id, summary: d.name });
  res.json(d);
});

// ── Plantillas de mensajes ──

settingsRouter.get('/templates', requirePermission('templates.manage'), async (_req, res) => {
  const items = await prisma.messageTemplate.findMany({ orderBy: [{ event: 'asc' }, { channel: 'asc' }] });
  res.json({ items: items.map((t) => ({ ...t, eventLabel: EVENT_LABELS[t.event] })), variables: TEMPLATE_VARIABLES });
});

settingsRouter.patch('/templates/:id', requirePermission('templates.manage'), async (req, res) => {
  const id = param(req, 'id');
  const data = body(
    req,
    z.object({
      subject: optStr(250),
      body: reqStr(5000),
      active: z.boolean(),
      whatsappTemplateName: optStr(100),
    }).partial(),
  );
  const before = await prisma.messageTemplate.findUnique({ where: { id } });
  if (!before) throw notFound('Plantilla');
  const t = await prisma.messageTemplate.update({ where: { id }, data });
  await audit(req, { action: 'MODIFICAR', entity: 'MessageTemplate', entityId: id, summary: `${EVENT_LABELS[t.event]} (${t.channel})`, changes: diff(before, data) });
  res.json(t);
});

/** Restaura el asunto y el texto originales de una plantilla (conserva activación y plantilla de WhatsApp). */
settingsRouter.post('/templates/:id/reset', requirePermission('templates.manage'), async (req, res) => {
  const id = param(req, 'id');
  const before = await prisma.messageTemplate.findUnique({ where: { id } });
  if (!before) throw notFound('Plantilla');
  const def = DEFAULT_TEMPLATES[before.event]?.[before.channel as 'EMAIL' | 'WHATSAPP'];
  if (!def) throw notFound('Plantilla');
  const data = { subject: def.subject ?? null, body: def.body };
  const t = await prisma.messageTemplate.update({ where: { id }, data });
  await audit(req, { action: 'RESTAURAR', entity: 'MessageTemplate', entityId: id, summary: `${EVENT_LABELS[t.event]} (${t.channel})`, changes: diff(before, data) });
  res.json(t);
});

// ── Estado de integraciones ──

const exec = promisify(execFile);

settingsRouter.get('/integrations', requirePermission('settings.manage'), async (_req, res) => {
  const smtp = env.smtpConfigured ? await verifySmtp() : { ok: false, error: 'No configurado' };
  let pgDump = false;
  try {
    await exec(env.PG_DUMP_PATH, ['--version']);
    pgDump = true;
  } catch {
    pgDump = false;
  }
  res.json({
    email: { configured: env.smtpConfigured, host: env.SMTP_HOST ?? null, from: env.SMTP_FROM ?? null, ...smtp },
    whatsapp: { configured: env.whatsappConfigured, phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID ?? null },
    storage: { driver: env.STORAGE_DRIVER, bucket: env.S3_BUCKET ?? null },
    verifactu: { environment: env.VERIFACTU_ENVIRONMENT, certificate: Boolean(env.VERIFACTU_CERT_PATH) },
    backups: { pgDump, dir: env.backupDir },
  });
});

settingsRouter.post('/integrations/test-email', requirePermission('settings.manage'), async (req, res) => {
  const { to } = body(req, z.object({ to: z.string().email() }));
  const company = await getCompany();
  try {
    await sendMail({
      to,
      subject: `Prueba de correo - ${company.name}`,
      text: 'La configuración de correo electrónico de SATGest funciona correctamente.',
      html: '<p>La configuración de correo electrónico de <b>SATGest</b> funciona correctamente.</p>',
    });
    res.json({ ok: true });
  } catch (err) {
    throw badRequest(`No se pudo enviar: ${(err as Error).message}`);
  }
});
