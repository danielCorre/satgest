import { doc, getDoc } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx } from '../core/context';
import { nowIso, plain, ref } from '../core/db';
import { DEFAULT_TEMPLATES, type TemplateEvent } from '../core/default-templates';
import type { Company } from '../core/defaults';
import { badRequest, conflict, notFound } from '../core/errors';
import { optEmail, optStr, parse, reqStr, sortBy } from '../core/http';
import { Router } from '../core/router';
import { batched, transact, type Writer } from '../core/tx';
import { deviceIndex } from './devices';
import { prepareFile } from './files';
import { audit, diff, EVENT_LABELS, getCatalog, getCompany, getTemplates, invalidate, TEMPLATE_VARIABLES, type Catalog } from './shared';
import { ticketIndex } from './tickets-core';
import { getUsers } from './shared';

export const companySchema = z.object({
  name: reqStr(150),
  legalName: reqStr(200),
  taxId: z.string().trim().max(20),
  address: optStr(250),
  postalCode: optStr(10),
  city: optStr(100),
  province: optStr(100),
  country: reqStr(60),
  phone: optStr(30),
  email: optEmail,
  website: optStr(200),
  defaultTaxRate: z.coerce.number().min(0).max(100),
  hourlyRate: z.coerce.number().min(0).max(10000),
  quoteValidityDays: z.coerce.number().int().min(1).max(365),
  warrantyDays: z.coerce.number().int().min(0).max(3650),
  defaultRepairDays: z.coerce.number().int().min(1).max(365),
  accessCodeRetentionDays: z.coerce.number().int().min(0).max(365),
  requireQualityControl: z.boolean(),
  labelWidthMm: z.coerce.number().int().min(25).max(150),
  labelHeightMm: z.coerce.number().int().min(15).max(150),
  receptionConditions: z.string().max(10000),
  quoteConditions: z.string().max(10000),
  deliveryConditions: z.string().max(10000),
  privacyNotice: z.string().max(10000),
  notifyByEmail: z.boolean(),
  notifyByWhatsapp: z.boolean(),
});

/** Datos de la empresa visibles sin sesión (cabeceras, formulario web, consulta pública). */
export function writePublicCompany(w: Writer, ctx: Ctx, c: Company, catalog: Catalog, logo?: string | null) {
  w.set(
    ref(ctx, 'public', 'company'),
    {
      name: c.name,
      legalName: c.legalName,
      taxId: c.taxId,
      phone: c.phone,
      email: c.email,
      website: c.website,
      address: [c.address, c.postalCode, c.city, c.province].filter(Boolean).join(', '),
      addressLines: [c.address, [c.postalCode, c.city].filter(Boolean).join(' '), c.province].filter(Boolean),
      privacyNotice: c.privacyNotice,
      quoteConditions: c.quoteConditions,
      hasLogo: !!c.logoFileId,
      logoVersion: c.logoFileId,
      categories: sortBy(catalog.categories.filter((x) => x.active), (x) => x.sortOrder * 1000 + 0).map((x) => ({ id: x.id, name: x.name })),
      updatedAt: nowIso(),
      ...(logo !== undefined ? { logo } : {}),
    },
    { merge: true },
  );
}

async function saveCatalog(ctx: Ctx, mutate: (c: Catalog) => void, auditEntry?: Parameters<typeof audit>[1]) {
  const company = await getCompany(ctx);
  const catalog = await transact(ctx, async (t) => {
    const s = await t.get(ref(ctx, 'config', 'catalog'));
    const c: Catalog = { branches: [], departments: [], taxRates: [], categories: [], ...(s.exists() ? plain(s.data() as Catalog) : {}) };
    mutate(c);
    t.set(ref(ctx, 'config', 'catalog'), c);
    writePublicCompany(t, ctx, company, c);
    return c;
  });
  invalidate(ctx, 'catalog');
  if (auditEntry) await audit(ctx, auditEntry);
  return catalog;
}

const taxSchema = z.object({ name: reqStr(60), rate: z.coerce.number().min(0).max(100), isDefault: z.boolean().default(false), active: z.boolean().default(true) });
const categorySchema = z.object({ name: reqStr(80), sortOrder: z.coerce.number().int().default(0), active: z.boolean().default(true) });
const branchSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,10}$/, 'Código: letras, números o guiones (máx. 10)'),
  name: reqStr(120),
  address: optStr(250),
  city: optStr(100),
  phone: optStr(30),
  email: optEmail,
  active: z.boolean().default(true),
});
const deptSchema = z.object({ name: reqStr(100), description: optStr(300), active: z.boolean().default(true) });

const newId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);

export function registerSettings(r: Router) {
  const manage = { perms: ['settings.manage'] } as const;

  r.get('/settings/company', { access: 'staff' }, ({ ctx }) => getCompany(ctx));

  r.patch('/settings/company', { perms: [...manage.perms] }, async ({ ctx, body }) => {
    const data = parse(companySchema.partial(), body);
    const before = await getCompany(ctx);
    const catalog = await getCatalog(ctx);
    const updated = { ...before, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)), updatedAt: nowIso() } as Company;
    await batched(ctx, (w) => {
      w.set(ref(ctx, 'config', 'company'), updated);
      writePublicCompany(w, ctx, updated, catalog);
    });
    invalidate(ctx, 'company');
    await audit(ctx, { action: 'MODIFICAR', entity: 'CompanySettings', entityId: '1', changes: diff(before as never, data as never) });
    return updated;
  });

  /** Logotipo: se reduce en el navegador y se guarda en los datos públicos de la empresa. */
  r.post('/settings/company/logo', { perms: [...manage.perms] }, async ({ ctx, body }) => {
    const { files } = body as { files: File[] };
    const f = files?.[0];
    if (!f) throw badRequest('Seleccione un archivo de imagen');
    const logo = await logoDataUrl(f);
    const version = `logo-${Date.now()}`;
    const company = { ...(await getCompany(ctx)), logoFileId: version };
    const catalog = await getCatalog(ctx);
    await batched(ctx, (w) => {
      w.set(ref(ctx, 'config', 'company'), company);
      writePublicCompany(w, ctx, company, catalog, logo);
    });
    invalidate(ctx, 'company', 'logo');
    await audit(ctx, { action: 'MODIFICAR', entity: 'CompanySettings', summary: 'Logotipo actualizado' });
    return { logoFileId: version };
  });

  r.delete('/settings/company/logo', { perms: [...manage.perms] }, async ({ ctx }) => {
    const company = { ...(await getCompany(ctx)), logoFileId: null };
    const catalog = await getCatalog(ctx);
    await batched(ctx, (w) => {
      w.set(ref(ctx, 'config', 'company'), company);
      writePublicCompany(w, ctx, company, catalog, null);
    });
    invalidate(ctx, 'company', 'logo');
    await audit(ctx, { action: 'MODIFICAR', entity: 'CompanySettings', summary: 'Logotipo eliminado' });
  });

  // ── Tipos de IVA ──
  r.get('/settings/tax-rates', { access: 'staff' }, async ({ ctx }) => sortBy((await getCatalog(ctx)).taxRates, (t) => t.rate, 'desc'));

  const setDefaultRate = async (ctx: Ctx, rate: number) => {
    const company = { ...(await getCompany(ctx)), defaultTaxRate: rate };
    await batched(ctx, (w) => w.set(ref(ctx, 'config', 'company'), company));
    invalidate(ctx, 'company');
  };

  r.post('/settings/tax-rates', { perms: [...manage.perms] }, async ({ ctx, body }) => {
    const data = parse(taxSchema, body);
    const rate = { id: newId(), ...data };
    await saveCatalog(ctx, (c) => {
      if (c.taxRates.some((t) => t.rate === data.rate)) throw conflict('Ya existe un tipo de IVA con ese porcentaje');
      if (data.isDefault) c.taxRates = c.taxRates.map((t) => ({ ...t, isDefault: false }));
      c.taxRates.push(rate);
    }, { action: 'CREAR', entity: 'TaxRate', entityId: rate.id, summary: `${rate.name} ${data.rate}%` });
    if (data.isDefault) await setDefaultRate(ctx, data.rate);
    return rate;
  });

  r.patch('/settings/tax-rates/:id', { perms: [...manage.perms] }, async ({ ctx, params, body }) => {
    const data = parse(taxSchema.partial(), body);
    let out: Catalog['taxRates'][number] | undefined;
    await saveCatalog(ctx, (c) => {
      const cur = c.taxRates.find((t) => t.id === params.id);
      if (!cur) throw notFound('Tipo de IVA');
      if (data.isDefault) c.taxRates = c.taxRates.map((t) => ({ ...t, isDefault: false }));
      c.taxRates = c.taxRates.map((t) => (t.id === cur.id ? (out = { ...cur, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) }) : t));
    }, { action: 'MODIFICAR', entity: 'TaxRate', entityId: params.id, changes: data });
    if (out?.isDefault) await setDefaultRate(ctx, out.rate);
    return out;
  });

  // ── Categorías de dispositivos ──
  r.get('/settings/device-categories', { access: 'staff' }, async ({ ctx }) => {
    const [catalog, devices] = await Promise.all([getCatalog(ctx), deviceIndex(ctx).all()]);
    return sortBy(catalog.categories, (c) => `${String(c.sortOrder).padStart(6, '0')}${c.name.toLowerCase()}`).map((c) => ({ ...c, _count: { devices: devices.filter((d) => d.categoryId === c.id).length } }));
  });

  r.post('/settings/device-categories', { perms: [...manage.perms] }, async ({ ctx, body }) => {
    const data = parse(categorySchema, body);
    const cat = { id: newId(), ...data };
    await saveCatalog(ctx, (c) => {
      if (c.categories.some((x) => x.name.toLowerCase() === data.name.toLowerCase())) throw conflict('Ya existe una categoría con ese nombre');
      c.categories.push(cat);
    }, { action: 'CREAR', entity: 'DeviceCategory', entityId: cat.id, summary: cat.name });
    return cat;
  });

  r.patch('/settings/device-categories/:id', { perms: [...manage.perms] }, async ({ ctx, params, body }) => {
    const data = parse(categorySchema.partial(), body);
    let out: Catalog['categories'][number] | undefined;
    await saveCatalog(ctx, (c) => {
      const cur = c.categories.find((x) => x.id === params.id);
      if (!cur) throw notFound('Categoría');
      c.categories = c.categories.map((x) => (x.id === cur.id ? (out = { ...cur, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) }) : x));
    }, { action: 'MODIFICAR', entity: 'DeviceCategory', entityId: params.id, summary: data.name });
    return out;
  });

  r.delete('/settings/device-categories/:id', { perms: [...manage.perms] }, async ({ ctx, params }) => {
    const used = (await deviceIndex(ctx).all()).filter((d) => d.categoryId === params.id).length;
    if (used) throw conflict(`La categoría tiene ${used} equipos asociados. Desactívela en lugar de eliminarla.`);
    await saveCatalog(ctx, (c) => {
      c.categories = c.categories.filter((x) => x.id !== params.id);
    }, { action: 'ELIMINAR', entity: 'DeviceCategory', entityId: params.id });
  });

  // ── Sedes y departamentos ──
  r.get('/settings/branches', { access: 'staff' }, async ({ ctx }) => {
    const [catalog, users, tickets] = await Promise.all([getCatalog(ctx), getUsers(ctx), ticketIndex(ctx).all()]);
    return sortBy(catalog.branches, (b) => b.name.toLowerCase()).map((b) => ({
      ...b,
      _count: { users: users.filter((u) => u.branchId === b.id).length, tickets: tickets.filter((t) => t.branchId === b.id).length },
    }));
  });

  r.post('/settings/branches', { perms: [...manage.perms] }, async ({ ctx, body }) => {
    const data = parse(branchSchema, body);
    const b = { id: newId(), address: null, city: null, phone: null, email: null, ...data, createdAt: nowIso() };
    await saveCatalog(ctx, (c) => {
      if (c.branches.some((x) => x.code === data.code)) throw conflict('Ya existe una sede con ese código');
      c.branches.push(b as Catalog['branches'][number]);
    }, { action: 'CREAR', entity: 'Branch', entityId: b.id, summary: b.name });
    return b;
  });

  r.patch('/settings/branches/:id', { perms: [...manage.perms] }, async ({ ctx, params, body }) => {
    const data = parse(branchSchema.partial(), body);
    let out: Catalog['branches'][number] | undefined;
    await saveCatalog(ctx, (c) => {
      const cur = c.branches.find((x) => x.id === params.id);
      if (!cur) throw notFound('Sede');
      c.branches = c.branches.map((x) => (x.id === cur.id ? (out = { ...cur, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) }) : x));
    }, { action: 'MODIFICAR', entity: 'Branch', entityId: params.id, summary: data.name });
    return out;
  });

  r.get('/settings/departments', { access: 'staff' }, async ({ ctx }) => {
    const [catalog, users, tickets] = await Promise.all([getCatalog(ctx), getUsers(ctx), ticketIndex(ctx).all()]);
    return sortBy(catalog.departments, (d) => d.name.toLowerCase()).map((d) => ({
      ...d,
      _count: { users: users.filter((u) => u.departmentId === d.id).length, tickets: tickets.filter((t) => t.departmentId === d.id).length },
    }));
  });

  r.post('/settings/departments', { perms: [...manage.perms] }, async ({ ctx, body }) => {
    const data = parse(deptSchema, body);
    const d = { id: newId(), description: null, ...data, createdAt: nowIso() };
    await saveCatalog(ctx, (c) => {
      if (c.departments.some((x) => x.name.toLowerCase() === data.name.toLowerCase())) throw conflict('Ya existe un departamento con ese nombre');
      c.departments.push(d as Catalog['departments'][number]);
    }, { action: 'CREAR', entity: 'Department', entityId: d.id, summary: d.name });
    return d;
  });

  r.patch('/settings/departments/:id', { perms: [...manage.perms] }, async ({ ctx, params, body }) => {
    const data = parse(deptSchema.partial(), body);
    let out: Catalog['departments'][number] | undefined;
    await saveCatalog(ctx, (c) => {
      const cur = c.departments.find((x) => x.id === params.id);
      if (!cur) throw notFound('Departamento');
      c.departments = c.departments.map((x) => (x.id === cur.id ? (out = { ...cur, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) }) : x));
    }, { action: 'MODIFICAR', entity: 'Department', entityId: params.id, summary: data.name });
    return out;
  });

  // ── Plantillas de mensajes ──
  r.get('/settings/templates', { perms: ['templates.manage'] }, async ({ ctx }) => {
    const items = sortBy(await getTemplates(ctx), (t) => `${t.event}${t.channel}`);
    return { items: items.map((t) => ({ ...t, eventLabel: EVENT_LABELS[t.event] })), variables: TEMPLATE_VARIABLES };
  });

  r.patch('/settings/templates/:id', { perms: ['templates.manage'] }, async ({ ctx, params, body }) => {
    const data = parse(z.object({ subject: optStr(250), body: reqStr(5000), active: z.boolean() }).partial(), body);
    const before = (await getTemplates(ctx)).find((t) => t.id === params.id);
    if (!before) throw notFound('Plantilla');
    const t = { ...before, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)), updatedAt: nowIso() };
    const { id: _id, ...rest } = t;
    await batched(ctx, (w) => w.set(ref(ctx, 'templates', before.id), rest));
    invalidate(ctx, 'templates');
    await audit(ctx, { action: 'MODIFICAR', entity: 'MessageTemplate', entityId: before.id, summary: `${EVENT_LABELS[t.event]} (${t.channel})`, changes: diff(before as never, data as never) });
    return t;
  });

  /** Restaura el asunto y el texto originales de una plantilla (conserva si está activa). */
  r.post('/settings/templates/:id/reset', { perms: ['templates.manage'] }, async ({ ctx, params }) => {
    const before = (await getTemplates(ctx)).find((t) => t.id === params.id);
    if (!before) throw notFound('Plantilla');
    const def = DEFAULT_TEMPLATES[before.event as TemplateEvent]?.[before.channel as 'EMAIL' | 'WHATSAPP'];
    if (!def) throw notFound('Plantilla');
    const t = { ...before, subject: def.subject ?? null, body: def.body, updatedAt: nowIso() };
    const { id: _id, ...rest } = t;
    await batched(ctx, (w) => w.set(ref(ctx, 'templates', before.id), rest));
    invalidate(ctx, 'templates');
    await audit(ctx, { action: 'RESTAURAR', entity: 'MessageTemplate', entityId: before.id, summary: `${EVENT_LABELS[t.event]} (${t.channel})` });
    return t;
  });

  // ── Estado de la conexión con Firebase ──
  r.get('/settings/integrations', { perms: [...manage.perms] }, async ({ ctx }) => {
    const setup = await getDoc(doc(ctx.db, 'meta', 'setup'));
    return {
      firebase: {
        projectId: ctx.options.projectId ?? null,
        authDomain: ctx.options.authDomain ?? null,
        emulator: !!ctx.emulator,
        installedAt: setup.exists() ? plain(setup.data()).createdAt ?? null : null,
      },
      email: { mode: 'manual', note: 'Los correos y WhatsApp a clientes se envían desde Comunicaciones con su propia cuenta.' },
      authEmails: { provider: 'Firebase Authentication', note: 'Los correos de activación y de restablecer contraseña los envía Firebase.' },
    };
  });
}

/** Reduce el logotipo a un PNG de 360 px como máximo (cabe holgado en un documento de Firestore). */
async function logoDataUrl(f: File): Promise<string> {
  const prepared = await prepareFile(f, f.name, { kind: 'LOGO', imagesOnly: true });
  const blob = new Blob([prepared.bytes as BlobPart], { type: prepared.mimeType });
  if (typeof createImageBitmap === 'undefined' || typeof document === 'undefined') {
    return `data:${prepared.mimeType};base64,${btoa(String.fromCharCode(...prepared.bytes))}`;
  }
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 360 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  const url = canvas.toDataURL('image/png');
  if (url.length > 700_000) throw badRequest('El logotipo es demasiado grande. Use una imagen más sencilla.');
  return url;
}

export async function getPublicCompany(ctx: Ctx) {
  const s = await getDoc(doc(ctx.db, 'public', 'company'));
  return s.exists() ? plain(s.data()) : null;
}
