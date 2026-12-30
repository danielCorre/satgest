import { env } from '../../config/env.js';
import { DEFAULT_TEMPLATES } from './default-templates.js';
import { companyAddressLines, getCompany } from '../../lib/company.js';
import { logger } from '../../lib/logger.js';
import { ChannelNotConfiguredError, sendMail } from '../../lib/mailer.js';
import { formatEUR } from '../../lib/money.js';
import { fmtDate, fmtDateTime, TICKET_STATUS_LABELS } from '../../lib/labels.js';
import { prisma } from '../../lib/prisma.js';
import { sendWhatsapp } from '../../lib/whatsapp.js';
import { renderQuotePdf } from '../../lib/pdf/quote.js';
import type { MessageChannel, NotificationEvent } from '../../generated/prisma/enums.js';
import type { User } from '../../generated/prisma/client.js';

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

/** Variables disponibles en plantillas (se documentan en la pantalla de plantillas). */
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
  'enlace',
  'usuario_nombre',
  'mensaje',
] as const;

type AttachmentRef = { type: 'quotePdf'; id: string };

const SECTION = /\{\{([#^])\s*(\w+)\s*\}\}([\s\S]*?)\{\{\/\s*\2\s*\}\}/g;

/**
 * Sustituye {{variable}} por su valor. Admite secciones condicionales:
 *   {{#variable}}texto{{/variable}}  → solo si la variable tiene valor
 *   {{^variable}}texto{{/variable}}  → solo si está vacía (p. ej. presupuesto sin reparación asociada)
 */
export function renderTemplate(text: string, vars: Record<string, string>) {
  let out = text;
  for (let i = 0; i < 10 && SECTION.test(out); i++) {
    SECTION.lastIndex = 0;
    out = out.replace(SECTION, (_m, kind: string, key: string, inner: string) => ((kind === '#') === Boolean(vars[key]?.trim()) ? inner : ''));
  }
  SECTION.lastIndex = 0;
  return out.replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key: string) => vars[key] ?? '');
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function toHtml(text: string, companyName: string) {
  const body = escapeHtml(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#c2410c">$1</a>')
    .replace(/\n/g, '<br>');
  return `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Segoe UI,Arial,sans-serif;color:#0f172a">
  <table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
  <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;overflow:hidden">
  <tr><td style="background:#9a3412;color:#fff;padding:16px 24px;font-size:18px;font-weight:600">${escapeHtml(companyName)}</td></tr>
  <tr><td style="padding:24px;font-size:14px;line-height:1.6">${body}</td></tr>
  <tr><td style="padding:12px 24px;font-size:11px;color:#64748b;border-top:1px solid #e2e8f0">Este mensaje se ha generado automáticamente desde nuestro sistema de gestión de reparaciones.</td></tr>
  </table></td></tr></table></body></html>`;
}

export const trackingUrl = (number: string, code: string) =>
  `${env.APP_URL}/seguimiento?numero=${encodeURIComponent(number)}&codigo=${encodeURIComponent(code)}`;

interface Ctx {
  clientId?: string | null;
  ticketId?: string | null;
  quoteId?: string | null;
  extra?: Record<string, string>;
}

async function buildVars(ctx: Ctx) {
  const company = await getCompany();
  const vars: Record<string, string> = {
    empresa_nombre: company.name,
    empresa_telefono: company.phone ?? '',
    empresa_email: company.email ?? '',
    empresa_direccion: companyAddressLines(company).join(', '),
  };
  const client = ctx.clientId ? await prisma.client.findUnique({ where: { id: ctx.clientId } }) : null;
  if (client) {
    vars.cliente_nombre = client.contactPerson && client.type === 'EMPRESA' ? client.contactPerson : client.name;
    // El enlace al portal solo tiene sentido si el cliente tiene acceso.
    const portalUsers = await prisma.user.count({ where: { clientId: client.id, role: 'CLIENTE', active: true } });
    if (portalUsers) vars.portal_url = `${env.APP_URL}/portal`;
  }

  if (ctx.ticketId) {
    const t = await prisma.ticket.findUnique({ where: { id: ctx.ticketId }, include: { device: true, technicalReport: true } });
    if (t) {
      Object.assign(vars, {
        ticket_numero: t.number,
        ticket_estado: TICKET_STATUS_LABELS[t.status],
        ticket_problema: t.problemDescription,
        fecha_entrada: fmtDateTime(t.receivedAt),
        fecha_estimada: t.estimatedDate ? fmtDate(t.estimatedDate) : 'pendiente de determinar',
        codigo_seguimiento: t.trackingCode,
        enlace_seguimiento: trackingUrl(t.number, t.trackingCode),
        observaciones: t.publicNotes ?? '',
        equipo: `${t.device.brand} ${t.device.model}`.trim(),
        equipo_serie: t.device.serialNumber ?? '',
        diagnostico: t.technicalReport?.diagnosis ?? t.initialDiagnosis ?? '',
      });
    }
  }
  if (ctx.quoteId) {
    const q = await prisma.quote.findUnique({ where: { id: ctx.quoteId } });
    if (q) {
      Object.assign(vars, { presupuesto_numero: q.number, presupuesto_total: formatEUR(q.total), presupuesto_validez: fmtDate(q.validUntil) });
      // Sin reparación asociada no hay consulta pública: la decisión se toma desde el portal (si tiene acceso).
      if (!vars.enlace_seguimiento && vars.portal_url) vars.enlace_seguimiento = `${env.APP_URL}/portal/presupuestos`;
    }
  }
  return { vars: { ...vars, ...(ctx.extra ?? {}) }, client, company };
}

/**
 * Notifica a un cliente un evento del ciclo de reparación por los canales que tenga
 * configurados (preferencia del cliente + canales activos en la empresa) y crea un aviso
 * en el portal para sus usuarios.
 */
export async function notifyClient(event: NotificationEvent, ctx: Ctx & { attachments?: AttachmentRef[] }) {
  try {
    const { vars, client, company } = await buildVars(ctx);
    if (!client || client.anonymizedAt) return;

    const channels: MessageChannel[] = [];
    const pref = client.preferredChannel;
    if (company.notifyByEmail && client.email && (pref === 'EMAIL' || pref === 'AMBOS')) channels.push('EMAIL');
    if (company.notifyByWhatsapp && client.phone && (pref === 'WHATSAPP' || pref === 'AMBOS')) channels.push('WHATSAPP');
    // Si el cliente prefiere WhatsApp pero no está activo en la empresa, se usa el email como respaldo.
    if (pref === 'WHATSAPP' && !company.notifyByWhatsapp && company.notifyByEmail && client.email) channels.push('EMAIL');

    for (const channel of channels) {
      const tpl = await prisma.messageTemplate.findUnique({ where: { event_channel: { event, channel } } });
      if (!tpl || !tpl.active) continue;
      const msg = await prisma.outboundMessage.create({
        data: {
          event,
          channel,
          templateId: tpl.id,
          clientId: client.id,
          ticketId: ctx.ticketId ?? null,
          recipient: channel === 'EMAIL' ? client.email! : client.phone!,
          subject: tpl.subject ? renderTemplate(tpl.subject, vars) : null,
          body: renderTemplate(tpl.body, vars),
          attachments: channel === 'EMAIL' && ctx.attachments?.length ? ctx.attachments : undefined,
        },
      });
      queueDispatch(msg.id);
    }

    // Aviso dentro del portal para los usuarios del cliente.
    const portalUsers = await prisma.user.findMany({ where: { clientId: client.id, active: true }, select: { id: true } });
    if (portalUsers.length) {
      const title = EVENT_LABELS[event] + (vars.ticket_numero ? ` · ${vars.ticket_numero}` : '');
      await prisma.notification.createMany({
        data: portalUsers.map((u) => ({
          userId: u.id,
          title,
          body: vars.ticket_estado ? `Estado actual: ${vars.ticket_estado}` : null,
          link: ctx.ticketId ? `/portal/reparaciones/${ctx.ticketId}` : '/portal',
        })),
      });
    }
  } catch (err) {
    logger.error({ err, event }, 'Error generando notificación al cliente');
  }
}

/** Correo directo a un usuario (activación del portal, restablecer contraseña). */
export async function notifyUserByEmail(event: 'ACCESO_PORTAL' | 'RESTABLECER_CONTRASENA', user: Pick<User, 'email' | 'name' | 'clientId'>, link: string) {
  const { vars } = await buildVars({ clientId: user.clientId, extra: { enlace: link, usuario_nombre: user.name } });
  const tpl = await prisma.messageTemplate.findUnique({ where: { event_channel: { event, channel: 'EMAIL' } } });
  const subject = renderTemplate(tpl?.subject ?? EVENT_LABELS[event], vars);
  const body = renderTemplate(tpl?.body ?? `Hola {{usuario_nombre}},\n\nAcceda al siguiente enlace: {{enlace}}`, vars);
  const msg = await prisma.outboundMessage.create({
    data: { event, channel: 'EMAIL', templateId: tpl?.id, clientId: user.clientId, recipient: user.email, subject, body },
  });
  queueDispatch(msg.id);
  return msg;
}

/** Avisos internos para el personal. */
export async function notifyUsers(userIds: (string | null | undefined)[], title: string, body?: string | null, link?: string | null) {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return;
  await prisma.notification.createMany({ data: ids.map((userId) => ({ userId, title, body: body ?? null, link: link ?? null })) });
}

export async function notifyRoles(roles: User['role'][], title: string, body?: string | null, link?: string | null, excludeUserId?: string) {
  const users = await prisma.user.findMany({ where: { role: { in: roles }, active: true, id: excludeUserId ? { not: excludeUserId } : undefined }, select: { id: true } });
  await notifyUsers(users.map((u) => u.id), title, body, link);
}

/**
 * Crea las plantillas por defecto que falten (por ejemplo, tras añadir un evento nuevo en una
 * actualización). Las existentes no se modifican, para respetar los cambios hechos en Configuración.
 */
export async function ensureDefaultTemplates() {
  const data = Object.entries(DEFAULT_TEMPLATES).flatMap(([event, channels]) =>
    Object.entries(channels).map(([channel, tpl]) => ({ event: event as NotificationEvent, channel: channel as MessageChannel, subject: tpl.subject ?? null, body: tpl.body })),
  );
  const r = await prisma.messageTemplate.createMany({ data, skipDuplicates: true });
  if (r.count) logger.info(`Plantillas de mensajes creadas: ${r.count}`);
}

// ── Envío ──

function queueDispatch(id: string) {
  if (env.isTest) return; // en pruebas los mensajes quedan pendientes y se envían explícitamente
  setImmediate(() => dispatchMessage(id).catch((err) => logger.error({ err, id }, 'Error enviando mensaje')));
}

async function resolveAttachments(refs: AttachmentRef[] | null) {
  if (!refs) return [];
  const out: { filename: string; content: Buffer; contentType: string }[] = [];
  for (const ref of refs) {
    if (ref.type === 'quotePdf') {
      const { buffer, filename } = await renderQuotePdf(ref.id);
      out.push({ filename, content: buffer, contentType: 'application/pdf' });
    }
  }
  return out;
}

export async function dispatchMessage(id: string) {
  const msg = await prisma.outboundMessage.findUnique({ where: { id }, include: { template: true, client: true } });
  if (!msg || msg.status === 'ENVIADO') return msg;
  const company = await getCompany();
  try {
    if (msg.channel === 'EMAIL') {
      await sendMail({
        to: msg.recipient,
        subject: msg.subject ?? company.name,
        text: msg.body,
        html: toHtml(msg.body, company.name),
        replyTo: company.email,
        attachments: await resolveAttachments(msg.attachments as AttachmentRef[] | null),
      });
    } else {
      await sendWhatsapp({ to: msg.recipient, text: msg.body, templateName: msg.template?.whatsappTemplateName, clientName: msg.client?.name });
    }
    return prisma.outboundMessage.update({ where: { id }, data: { status: 'ENVIADO', sentAt: new Date(), error: null, attempts: { increment: 1 } } });
  } catch (err) {
    const notConfigured = err instanceof ChannelNotConfiguredError;
    return prisma.outboundMessage.update({
      where: { id },
      data: { status: notConfigured ? 'NO_CONFIGURADO' : 'ERROR', error: (err as Error).message.slice(0, 2000), attempts: { increment: 1 } },
    });
  }
}
