import { addDoc, arrayUnion, collection, doc, getDocs, query, serverTimestamp, where, type DocumentReference } from 'firebase/firestore';
import type { Ctx, Profile } from '../core/context';
import { nowIso, read, ref } from '../core/db';
import { COMPANY_DEFAULTS, type Company } from '../core/defaults';
import { DEFAULT_TEMPLATES } from '../core/default-templates';
import { fmtDate, fmtDateTime, TICKET_STATUS_LABELS } from '../core/labels';
import { formatEUR } from '../core/money';
import { STAFF_ROLES } from '../core/permissions';
import type { Writer } from '../core/tx';
import type { ActivityType, MessageChannel, NotificationEvent, Role } from '../core/types';

// ───────────────────────── Configuración ─────────────────────────

async function cached<T>(ctx: Ctx, key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = ctx.cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as T;
  const value = await load();
  ctx.cache.set(key, { value, at: Date.now() });
  return value;
}
export const invalidate = (ctx: Ctx, ...keys: string[]) => keys.forEach((k) => ctx.cache.delete(k));

export async function getCompany(ctx: Ctx): Promise<Company> {
  return cached(ctx, 'company', 30_000, async () => ({ ...COMPANY_DEFAULTS, ...((await read<Company>(ref(ctx, 'config', 'company'))) ?? {}) }));
}

export interface Branch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  active: boolean;
  createdAt: string;
}
export interface Department {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  createdAt: string;
}
export interface TaxRate {
  id: string;
  name: string;
  rate: number;
  isDefault: boolean;
  active: boolean;
}
export interface Category {
  id: string;
  name: string;
  sortOrder: number;
  active: boolean;
}
export interface Catalog {
  branches: Branch[];
  departments: Department[];
  taxRates: TaxRate[];
  categories: Category[];
}

export async function getCatalog(ctx: Ctx): Promise<Catalog> {
  return cached(ctx, 'catalog', 30_000, async () => {
    const c = await read<Partial<Catalog>>(ref(ctx, 'config', 'catalog'));
    return { branches: c?.branches ?? [], departments: c?.departments ?? [], taxRates: c?.taxRates ?? [], categories: c?.categories ?? [] };
  });
}

export const companyAddressLines = (c: Company) =>
  [c.address, [c.postalCode, c.city].filter(Boolean).join(' '), c.province].filter((s): s is string => !!s && s.trim() !== '');

/** Personal (y usuarios del portal) para nombres, asignaciones y avisos. */
export async function getUsers(ctx: Ctx): Promise<Profile[]> {
  return cached(ctx, 'users', 60_000, async () => {
    const snap = await getDocs(query(collection(ctx.db, 'users'), where('role', 'in', STAFF_ROLES)));
    return snap.docs.map((d) => ({ ...(d.data() as Profile), id: d.id }));
  });
}
export const userRef = (u: { id: string; name: string } | null | undefined) => (u ? { id: u.id, name: u.name } : null);

// ───────────────────────── Auditoría ─────────────────────────

const SENSITIVE = /password|accessCode|token|hash|code$/i;
function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SENSITIVE.test(k) ? '[protegido]' : scrub(v)]));
  }
  return value instanceof Date ? value.toISOString() : (value ?? null);
}

/** Diferencias entre dos objetos (solo claves de `after`). */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  const n = (x: unknown) => (x instanceof Date ? x.toISOString() : (x ?? null));
  for (const [k, v] of Object.entries(after)) {
    if (v === undefined) continue;
    if (JSON.stringify(n(before[k])) !== JSON.stringify(n(v))) out[k] = { from: n(before[k]), to: n(v) };
  }
  return out;
}

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string | null;
  summary?: string | null;
  changes?: unknown;
}

/** Registro de auditoría (solo se puede añadir; nadie puede modificarlo ni borrarlo). No interrumpe la operación si falla. */
export async function audit(ctx: Ctx, entry: AuditEntry) {
  const u = ctx.user;
  if (!u) return;
  try {
    await addDoc(collection(ctx.db, 'audit'), {
      userId: u.id,
      userLabel: `${u.name} <${u.email}>`,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      summary: entry.summary ?? null,
      changes: entry.changes === undefined ? null : scrub(entry.changes),
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 300) : null,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    console.error('No se pudo registrar la auditoría', err);
  }
}

// ───────────────────────── Avisos internos ─────────────────────────

export function notifyUsers(w: Writer, ctx: Ctx, userIds: (string | null | undefined)[], title: string, body?: string | null, link?: string | null) {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  for (const uid of ids) {
    w.set(doc(collection(ctx.db, 'users', uid, 'notifications')), { title, body: body ?? null, link: link ?? null, readAt: null, createdAt: nowIso() });
  }
}

export async function notifyRoles(w: Writer, ctx: Ctx, roles: Role[], title: string, body?: string | null, link?: string | null, excludeUserId?: string | null) {
  const users = (await getUsers(ctx)).filter((u) => u.active && roles.includes(u.role) && u.id !== excludeUserId);
  notifyUsers(w, ctx, users.map((u) => u.id), title, body, link);
}

// ───────────────────────── Línea de tiempo del ticket ─────────────────────────

export function logActivity(
  w: Writer,
  ctx: Ctx,
  t: { id: string; trackingId: string },
  type: ActivityType,
  content: string,
  opts: { isPublic?: boolean; meta?: unknown; user?: { id: string; name: string } | null } = {},
) {
  const r = doc(collection(ctx.db, 'tickets', t.id, 'activities'));
  const user = opts.user === undefined ? userRef(ctx.user) : opts.user;
  const createdAt = nowIso();
  const row = { type, content, isPublic: opts.isPublic ?? false, meta: opts.meta ?? null, user, createdAt };
  w.set(r, row);
  if (row.isPublic) {
    w.set(ref(ctx, 'tracking', t.trackingId), { activities: arrayUnion({ id: r.id, type, content, at: createdAt }) }, { merge: true });
  }
  return { id: r.id, ...row };
}

// ───────────────────────── Comunicaciones al cliente ─────────────────────────

export const EVENT_LABELS: Record<NotificationEvent, string> = {
  EQUIPO_REGISTRADO: 'Equipo registrado',
  TICKET_ABIERTO: 'Ticket abierto',
  SOLICITUD_RECIBIDA: 'Solicitud recibida (formulario web)',
  DIAGNOSTICO_COMPLETADO: 'Diagnóstico completado',
  PRESUPUESTO_ENVIADO: 'Presupuesto enviado',
  PRESUPUESTO_APROBADO: 'Presupuesto aprobado',
  REPARACION_RETRASADA: 'Reparación retrasada',
  REPARACION_TERMINADA: 'Reparación terminada',
  LISTO_PARA_RECOGER: 'Equipo listo para recoger',
  EQUIPO_ENTREGADO: 'Equipo entregado',
  MENSAJE_SAT: 'Mensaje del servicio técnico',
  ACCESO_PORTAL: 'Acceso al portal de clientes',
  RESTABLECER_CONTRASENA: 'Restablecer contraseña',
};

export const TEMPLATE_VARIABLES = [
  'empresa_nombre',
  'empresa_telefono',
  'empresa_email',
  'empresa_direccion',
  'cliente_nombre',
  'ticket_numero',
  'ticket_estado',
  'ticket_problema',
  'fecha_entrada',
  'fecha_estimada',
  'codigo_seguimiento',
  'enlace_seguimiento',
  'observaciones',
  'equipo',
  'equipo_serie',
  'diagnostico',
  'presupuesto_numero',
  'presupuesto_total',
  'presupuesto_validez',
  'portal_url',
  'mensaje',
] as const;

const SECTION = /\{\{([#^])\s*(\w+)\s*\}\}([\s\S]*?)\{\{\/\s*\2\s*\}\}/g;
/** {{variable}} y secciones {{#variable}}…{{/variable}} (si tiene valor) o {{^variable}}…{{/variable}} (si está vacía). */
export function renderTemplate(text: string, vars: Record<string, string>) {
  let out = text;
  for (let i = 0; i < 10 && SECTION.test(out); i++) {
    SECTION.lastIndex = 0;
    out = out.replace(SECTION, (_m, kind: string, key: string, inner: string) => ((kind === '#') === Boolean(vars[key]?.trim()) ? inner : ''));
  }
  SECTION.lastIndex = 0;
  return out.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key: string) => vars[key] ?? '');
}

export interface Template {
  id: string;
  event: NotificationEvent;
  channel: MessageChannel;
  subject: string | null;
  body: string;
  active: boolean;
  updatedAt: string;
}

export async function getTemplates(ctx: Ctx): Promise<Template[]> {
  return cached(ctx, 'templates', 60_000, async () => {
    const snap = await getDocs(collection(ctx.db, 'templates'));
    const stored = new Map(snap.docs.map((d) => [d.id, { ...(d.data() as Template), id: d.id }]));
    // Las que falten se toman de las plantillas por defecto.
    const out: Template[] = [];
    for (const [event, channels] of Object.entries(DEFAULT_TEMPLATES)) {
      for (const [channel, tpl] of Object.entries(channels)) {
        const id = `${event}_${channel}`;
        out.push(stored.get(id) ?? { id, event: event as NotificationEvent, channel: channel as MessageChannel, subject: tpl.subject ?? null, body: tpl.body, active: true, updatedAt: '' });
      }
    }
    return out;
  });
}

export const trackingUrl = (ctx: Ctx, number: string, code: string) =>
  `${ctx.appUrl}/seguimiento?numero=${encodeURIComponent(number)}&codigo=${encodeURIComponent(code)}`;

export interface NotifyTarget {
  client: { id: string; name: string; type?: string; contactPerson?: string | null; email: string | null; phone: string | null; preferredChannel: string; anonymizedAt?: string | null } | null;
  ticket?: {
    id: string;
    number: string;
    trackingId: string;
    status: keyof typeof TICKET_STATUS_LABELS;
    problemDescription: string;
    receivedAt: string;
    estimatedDate: string | null;
    trackingCode: string;
    publicNotes: string | null;
    initialDiagnosis: string | null;
    device: { brand: string; model: string; serialNumber: string | null };
    technicalReport?: { diagnosis: string | null } | null;
  } | null;
  quote?: { id: string; number: string; total: number; validUntil: string } | null;
  extra?: Record<string, string>;
  /** Hay usuarios del portal para este cliente (para incluir el enlace). */
  portalUserIds?: string[];
}

/**
 * Prepara las comunicaciones al cliente de un evento según su canal preferido y los canales
 * activos en Configuración. En el plan gratuito de Firebase no hay servidor que envíe correos ni
 * WhatsApp, así que quedan en «Comunicaciones» listas para enviarse con un clic desde el correo
 * o el WhatsApp del taller. También crea el aviso en el portal para los usuarios del cliente.
 */
export async function notifyClient(w: Writer, ctx: Ctx, event: NotificationEvent, target: NotifyTarget) {
  const { client, ticket, quote } = target;
  if (!client || client.anonymizedAt) return;
  const company = await getCompany(ctx);
  const vars: Record<string, string> = {
    empresa_nombre: company.name,
    empresa_telefono: company.phone ?? '',
    empresa_email: company.email ?? '',
    empresa_direccion: companyAddressLines(company).join(', '),
    cliente_nombre: client.contactPerson && client.type === 'EMPRESA' ? client.contactPerson : client.name,
  };
  if (target.portalUserIds?.length) vars.portal_url = `${ctx.appUrl}/portal`;
  if (ticket) {
    Object.assign(vars, {
      ticket_numero: ticket.number,
      ticket_estado: TICKET_STATUS_LABELS[ticket.status],
      ticket_problema: ticket.problemDescription,
      fecha_entrada: fmtDateTime(new Date(ticket.receivedAt)),
      fecha_estimada: ticket.estimatedDate ? fmtDate(new Date(ticket.estimatedDate)) : 'pendiente de determinar',
      codigo_seguimiento: ticket.trackingCode,
      enlace_seguimiento: trackingUrl(ctx, ticket.number, ticket.trackingCode),
      observaciones: ticket.publicNotes ?? '',
      equipo: `${ticket.device.brand} ${ticket.device.model}`.trim(),
      equipo_serie: ticket.device.serialNumber ?? '',
      diagnostico: ticket.technicalReport?.diagnosis ?? ticket.initialDiagnosis ?? '',
    });
  }
  if (quote) {
    Object.assign(vars, { presupuesto_numero: quote.number, presupuesto_total: formatEUR(quote.total), presupuesto_validez: fmtDate(new Date(quote.validUntil)) });
    if (!vars.enlace_seguimiento && vars.portal_url) vars.enlace_seguimiento = `${ctx.appUrl}/portal/presupuestos`;
  }
  Object.assign(vars, target.extra ?? {});

  const channels: MessageChannel[] = [];
  const pref = client.preferredChannel;
  if (company.notifyByEmail && client.email && (pref === 'EMAIL' || pref === 'AMBOS')) channels.push('EMAIL');
  if (company.notifyByWhatsapp && client.phone && (pref === 'WHATSAPP' || pref === 'AMBOS')) channels.push('WHATSAPP');
  if (pref === 'WHATSAPP' && !company.notifyByWhatsapp && company.notifyByEmail && client.email) channels.push('EMAIL');

  const templates = await getTemplates(ctx);
  for (const channel of channels) {
    const tpl = templates.find((t) => t.event === event && t.channel === channel);
    if (!tpl || !tpl.active) continue;
    w.set(doc(collection(ctx.db, 'outbox')), {
      event,
      channel,
      templateId: tpl.id,
      clientId: client.id,
      client: { id: client.id, name: client.name },
      ticketId: ticket?.id ?? null,
      ticket: ticket ? { id: ticket.id, number: ticket.number } : null,
      quoteId: quote?.id ?? null,
      recipient: channel === 'EMAIL' ? client.email : client.phone,
      subject: tpl.subject ? renderTemplate(tpl.subject, vars) : null,
      body: renderTemplate(tpl.body, vars),
      status: 'PENDIENTE',
      error: null,
      attempts: 0,
      sentAt: null,
      sentBy: null,
      createdAt: nowIso(),
    });
  }
  if (target.portalUserIds?.length) {
    const title = EVENT_LABELS[event] + (vars.ticket_numero ? ` · ${vars.ticket_numero}` : '');
    notifyUsers(w, ctx, target.portalUserIds, title, vars.ticket_estado ? `Estado actual: ${vars.ticket_estado}` : null, ticket ? `/portal/reparaciones/${ticket.trackingId}` : '/portal');
  }
}

/** Usuarios del portal activos de un cliente. */
export async function portalUserIds(ctx: Ctx, clientId: string): Promise<string[]> {
  const snap = await getDocs(query(collection(ctx.db, 'users'), where('clientId', '==', clientId)));
  return snap.docs.filter((d) => d.data().active !== false && d.data().role === 'CLIENTE').map((d) => d.id);
}

export type { DocumentReference };
