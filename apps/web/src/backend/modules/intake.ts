import { isTechnician } from '../core/permissions';
import { collection, doc, getDoc, getDocs, Timestamp, writeBatch } from 'firebase/firestore';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { Ctx, Profile } from '../core/context';
import { nowIso, plain, randomToken, ref } from '../core/db';
import { ApiError, badRequest, notFound } from '../core/errors';
import { optDate, optEmail, optStr, parse, reqStr, sortBy } from '../core/http';
import { FileResult, Router } from '../core/router';
import { TicketPriorityValues } from '../core/types';
import { transact } from '../core/tx';
import { clientIndex, createClientTx, getClient } from './clients';
import { buildDevice, saveDevice } from './devices';
import { audit, diff, getCatalog, getUsers, notifyRoles, notifyUsers } from './shared';
import { ticketIndex } from './tickets-core';
import { createSchema, createTicketTx, notifyTicketClient } from './tickets';
import { batched } from '../core/tx';

export interface IntakeLinkDoc {
  id: string;
  name: string;
  welcomeText: string | null;
  token: string;
  branchId: string | null;
  assignedTechId: string | null;
  defaultPriority: (typeof TicketPriorityValues)[number];
  expiresAt: string | null;
  active: boolean;
  createdById: string;
  createdBy: { id: string; name: string };
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export const intakeUrl = (ctx: Ctx, token: string) => `${ctx.appUrl}/entrada/${token}`;
const newToken = () => randomToken(18);

/** Proyección pública del enlace (lo único que lee quien abre el formulario). */
function writeForm(w: { set: (r: ReturnType<typeof ref>, d: object) => unknown }, ctx: Ctx, l: IntakeLinkDoc) {
  w.set(ref(ctx, 'intakeForms', l.token), {
    linkId: l.id,
    name: l.name,
    welcomeText: l.welcomeText,
    active: l.active,
    expiresAt: l.expiresAt ? Timestamp.fromDate(new Date(l.expiresAt)) : null,
  });
}

const linkSchema = z.object({
  name: reqStr(120),
  welcomeText: optStr(2000),
  branchId: optStr(40),
  assignedTechId: optStr(40),
  defaultPriority: z.enum(TicketPriorityValues).default('NORMAL'),
  expiresAt: optDate,
});

async function checkRefs(ctx: Ctx, data: { branchId?: string | null; assignedTechId?: string | null }) {
  if (data.branchId && !(await getCatalog(ctx)).branches.some((b) => b.id === data.branchId && b.active)) throw badRequest('Sede no válida');
  if (data.assignedTechId && !(await getUsers(ctx)).some((u) => u.id === data.assignedTechId && u.active && isTechnician(u.role))) {
    throw badRequest('Técnico no válido');
  }
}

async function getLink(ctx: Ctx, id: string): Promise<IntakeLinkDoc> {
  const s = await getDoc(doc(ctx.db, 'intakeLinks', id));
  if (!s.exists()) throw notFound('Enlace');
  return plain({ ...(s.data() as IntakeLinkDoc), id: s.id });
}

async function linkView(ctx: Ctx, l: IntakeLinkDoc) {
  const [catalog, users, tickets] = await Promise.all([getCatalog(ctx), getUsers(ctx), ticketIndex(ctx).all()]);
  const b = catalog.branches.find((x) => x.id === l.branchId);
  const t = users.find((x) => x.id === l.assignedTechId);
  return {
    ...l,
    url: intakeUrl(ctx, l.token),
    branch: b ? { id: b.id, name: b.name } : null,
    assignedTech: t ? { id: t.id, name: t.name } : null,
    _count: { tickets: tickets.filter((x) => x.intakeLinkId === l.id).length },
  };
}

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

const closedLink = () => new ApiError(404, 'Este enlace de entrada no existe, ha caducado o ya no está activo.', 'NOT_FOUND');

async function usableForm(ctx: Ctx, token: string) {
  const s = await getDoc(doc(ctx.db, 'intakeForms', token)).catch(() => null);
  const f = s?.exists() ? s.data() : null;
  if (!f || !f.active || (f.expiresAt && (f.expiresAt as Timestamp).toMillis() < Date.now())) throw closedLink();
  return f;
}

export function registerIntake(r: Router) {
  const perms = { perms: ['intake.manage' as const] };

  r.get('/intake-links', perms, async ({ ctx }) => {
    const snap = await getDocs(collection(ctx.db, 'intakeLinks'));
    const links = snap.docs.map((d) => plain({ ...(d.data() as IntakeLinkDoc), id: d.id }));
    const sorted = sortBy(links, (l) => `${l.active ? 1 : 0}${l.createdAt}`, 'desc');
    return Promise.all(sorted.map((l) => linkView(ctx, l)));
  });

  r.post('/intake-links', perms, async ({ ctx, user, body }) => {
    const data = parse(linkSchema, body);
    await checkRefs(ctx, data);
    const now = nowIso();
    const l: IntakeLinkDoc = {
      id: doc(collection(ctx.db, 'intakeLinks')).id,
      name: data.name,
      welcomeText: data.welcomeText ?? null,
      token: newToken(),
      branchId: data.branchId ?? null,
      assignedTechId: data.assignedTechId ?? null,
      defaultPriority: data.defaultPriority,
      expiresAt: data.expiresAt ? data.expiresAt.toISOString() : null,
      active: true,
      createdById: user.id,
      createdBy: { id: user.id, name: user.name },
      lastUsedAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await batched(ctx, (w) => {
      const { id: _id, ...rest } = l;
      w.set(ref(ctx, 'intakeLinks', l.id), rest);
      writeForm(w, ctx, l);
    });
    await audit(ctx, { action: 'CREAR', entity: 'IntakeLink', entityId: l.id, summary: l.name });
    return linkView(ctx, l);
  });

  r.patch('/intake-links/:id', perms, async ({ ctx, params, body }) => {
    const data = parse(linkSchema.partial().extend({ active: z.boolean().optional() }), body);
    const before = await getLink(ctx, params.id!);
    await checkRefs(ctx, data);
    const changes = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) as Partial<z.infer<typeof linkSchema>> & { active?: boolean };
    const l: IntakeLinkDoc = {
      ...before,
      ...changes,
      expiresAt: 'expiresAt' in changes ? (changes.expiresAt ? changes.expiresAt.toISOString() : null) : before.expiresAt,
      updatedAt: nowIso(),
    } as IntakeLinkDoc;
    await batched(ctx, (w) => {
      const { id: _id, ...rest } = l;
      w.set(ref(ctx, 'intakeLinks', l.id), rest);
      writeForm(w, ctx, l);
    });
    await audit(ctx, { action: 'MODIFICAR', entity: 'IntakeLink', entityId: l.id, summary: l.name, changes: diff(before as never, changes as never) });
    return linkView(ctx, l);
  });

  /** Cambia la dirección del enlace: la anterior deja de funcionar (p. ej. si se ha difundido por error). */
  r.post('/intake-links/:id/regenerate', perms, async ({ ctx, params }) => {
    const before = await getLink(ctx, params.id!);
    const l = { ...before, token: newToken(), updatedAt: nowIso() };
    await batched(ctx, (w) => {
      const { id: _id, ...rest } = l;
      w.set(ref(ctx, 'intakeLinks', l.id), rest);
      w.delete(ref(ctx, 'intakeForms', before.token));
      writeForm(w, ctx, l);
    });
    await audit(ctx, { action: 'REGENERAR_ENLACE', entity: 'IntakeLink', entityId: l.id, summary: l.name });
    return linkView(ctx, l);
  });

  r.delete('/intake-links/:id', perms, async ({ ctx, params }) => {
    const l = await getLink(ctx, params.id!);
    // Los tickets creados se conservan (guardan su propia copia del nombre del enlace).
    await batched(ctx, (w) => {
      w.delete(ref(ctx, 'intakeLinks', l.id));
      w.delete(ref(ctx, 'intakeForms', l.token));
    });
    await audit(ctx, { action: 'ELIMINAR', entity: 'IntakeLink', entityId: l.id, summary: l.name });
  });

  /** Código QR del enlace, para imprimirlo en carteles o en el mostrador. */
  r.get('/intake-links/:id/qr.svg', perms, async ({ ctx, params }) => {
    const l = await getLink(ctx, params.id!);
    const svg = await QRCode.toString(intakeUrl(ctx, l.token), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return new FileResult(new Blob([svg], { type: 'image/svg+xml' }), 'qr-entrada.svg');
  });

  // ── Formulario público ──

  r.get('/public/intake/:token', { access: 'public' }, async ({ ctx, params }) => {
    const f = await usableForm(ctx, params.token!);
    const c = await getDoc(doc(ctx.db, 'public', 'company'));
    const company = c.exists() ? c.data() : {};
    return { name: f.name, welcomeText: f.welcomeText, companyName: company.name ?? '', privacyNotice: company.privacyNotice ?? '', categories: company.categories ?? [] };
  });

  /**
   * Envío del formulario: se guarda como solicitud y el personal la convierte en ticket
   * (automáticamente, en cuanto haya una sesión del personal abierta).
   */
  r.post('/public/intake/:token', { access: 'public' }, async ({ ctx, params, body }) => {
    const token = params.token!;
    await usableForm(ctx, token);
    const { acceptPrivacy: _a, website, ...data } = parse(submissionSchema, body);
    if (website) throw badRequest('No se pudo enviar la solicitud');
    const code = randomToken(16);
    const at = nowIso();
    await writeBatch(ctx.db)
      .set(doc(ctx.db, 'submissions', code), {
        token,
        status: 'PENDIENTE',
        name: data.name,
        phone: data.phone,
        email: data.email ?? null,
        categoryId: data.categoryId,
        brand: data.brand,
        model: data.model ?? null,
        serialNumber: data.serialNumber ?? null,
        problemDescription: data.problemDescription,
        accessories: data.accessories ?? null,
        acceptPrivacy: true,
        userAgent: navigator.userAgent.slice(0, 300),
        createdAt: at,
      })
      .commit()
      .catch((e: { code?: string }) => {
        if (e.code === 'permission-denied') throw closedLink();
        throw e;
      });
    return { code, status: 'PENDIENTE', number: null, trackingCode: null };
  });

  /** Estado de una solicitud enviada (el código solo lo conoce quien la envió). */
  r.get('/public/intake/submission/:code', { access: 'public' }, async ({ ctx, params }) => {
    const s = await getDoc(doc(ctx.db, 'submissions', params.code!));
    if (!s.exists()) throw notFound('Solicitud');
    const d = s.data();
    return { code: s.id, status: d.status, number: d.number ?? null, trackingCode: d.trackingCode ?? null, createdAt: d.createdAt, processedAt: d.processedAt ?? null };
  });
}

const digits = (v: string | null | undefined) => (v ?? '').replace(/\D/g, '');

/**
 * Convierte una solicitud del formulario web en cliente + equipo + ticket.
 * El cliente se reutiliza solo si coinciden a la vez el correo y el teléfono de una ficha
 * existente; si no, se da de alta uno nuevo (así nadie puede añadir solicitudes a la ficha de
 * otra persona conociendo solo uno de los dos datos).
 */
export async function processSubmission(ctx: Ctx, code: string) {
  const subRef = ref(ctx, 'submissions', code);
  const first = await getDoc(subRef);
  if (!first.exists() || first.data().status !== 'PENDIENTE') return null;
  const sub = first.data();
  const form = await getDoc(doc(ctx.db, 'intakeForms', sub.token as string));
  const link = form.exists() ? await getLink(ctx, form.data().linkId as string).catch(() => null) : null;
  const catalog = await getCatalog(ctx);
  const category = catalog.categories.find((c) => c.id === sub.categoryId) ?? catalog.categories.find((c) => c.active);
  if (!category) throw badRequest('No hay categorías de equipos configuradas');

  let existingId: string | null = null;
  if (sub.email) {
    const cands = (await clientIndex(ctx).all()).filter((c) => c.email === sub.email && !c.anonymizedAt && c.active);
    existingId = cands.find((c) => digits(c.phone) === digits(sub.phone) || digits(c.phone2) === digits(sub.phone))?.id ?? null;
  }
  const existing = existingId ? await getClient(ctx, existingId) : null;
  const users = await getUsers(ctx);
  const creator: Profile =
    users.find((u) => u.id === link?.createdById) ??
    ({ ...(ctx.user as Profile) } as Profile);
  const tech = link?.assignedTechId ? (users.find((u) => u.id === link.assignedTechId && u.active) ?? null) : null;

  const res = await transact(ctx, async (t) => {
    const s = await t.get(subRef);
    if (!s.exists() || s.data().status !== 'PENDIENTE') return null;
    const client =
      existing ??
      (await createClientTx(
        t,
        ctx,
        {
          type: 'PARTICULAR',
          name: sub.name,
          email: sub.email ?? null,
          phone: sub.phone,
          preferredChannel: sub.email ? 'EMAIL' : 'NINGUNO',
          privacyAccepted: true,
          marketingConsent: false,
          branchId: link?.branchId ?? null,
          notes: `Alta desde el formulario web «${link?.name ?? 'enlace eliminado'}».`,
        } as never,
        null,
      ));
    const device = buildDevice(
      ctx,
      { brand: sub.brand, model: sub.model || 'No indicado', serialNumber: sub.serialNumber ?? null, accessories: sub.accessories ?? null } as never,
      client,
      { id: category.id, name: category.name },
    );
    saveDevice(t, ctx, device);
    const data = parse(createSchema, {
      clientId: client.id,
      deviceId: device.id,
      priority: link?.defaultPriority ?? 'NORMAL',
      problemDescription: sub.problemDescription,
      accessoriesReceived: sub.accessories ?? null,
      branchId: link?.branchId ?? null,
      assignedTechId: link?.assignedTechId ?? null,
    });
    const { ticket } = await createTicketTx(
      t,
      ctx,
      { ...creator, branchId: link?.branchId ?? creator.branchId },
      data,
      { device, client, warranty: null, tech },
      { intakeLink: link ? { id: link.id, name: link.name } : null, system: `Solicitud recibida desde el formulario web «${link?.name ?? ''}»` },
    );
    if (existing && !existing.privacyAcceptedAt) t.update(ref(ctx, 'clients', existing.id), { privacyAcceptedAt: nowIso() });
    if (link) t.update(ref(ctx, 'intakeLinks', link.id), { lastUsedAt: nowIso() });
    // La solicitud se queda solo con la referencia (sus datos personales ya están en la ficha).
    t.set(subRef, { token: sub.token, status: 'PROCESADA', number: ticket.number, trackingCode: ticket.trackingCode, ticketId: ticket.id, createdAt: sub.createdAt, processedAt: nowIso() });
    return { ticket, client };
  });
  if (!res) return null;
  const { ticket } = res;
  await batched(ctx, async (w) => {
    const text = `${ticket.number} · ${ticket.client.name} · ${ticket.device.brand} ${ticket.device.model}`;
    const href = `/tickets/${ticket.id}`;
    await notifyRoles(w, ctx, ['ADMIN', 'RECEPCION', 'RESPONSABLE_TECNICO'], 'Nueva solicitud desde el formulario web', text, href);
    const extra = users.filter((u) => [link?.createdById, link?.assignedTechId].includes(u.id) && u.active && !['ADMIN', 'RECEPCION', 'RESPONSABLE_TECNICO'].includes(u.role));
    notifyUsers(w, ctx, extra.map((u) => u.id), link?.assignedTechId ? 'Nuevo trabajo asignado (formulario web)' : 'Nueva solicitud desde tu enlace', text, href);
    if (ticket.client.email) await notifyTicketClient(w, ctx, 'SOLICITUD_RECIBIDA', ticket);
  });
  await audit(ctx, { action: 'CREAR_DESDE_FORMULARIO', entity: 'Ticket', entityId: ticket.id, summary: `${ticket.number} · enlace «${link?.name ?? '-'}»` });
  return ticket;
}
