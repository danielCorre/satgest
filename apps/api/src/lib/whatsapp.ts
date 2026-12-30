import { env } from '../config/env.js';
import { ChannelNotConfiguredError } from './mailer.js';

/**
 * Integración con WhatsApp Business Cloud API (Meta).
 * - Con `templateName`: envía una plantilla aprobada en Meta con dos parámetros de cuerpo
 *   ({{1}} = nombre del cliente, {{2}} = texto del aviso). Necesario para mensajes iniciados
 *   por la empresa fuera de la ventana de 24 h.
 * - Sin plantilla: envía texto libre (solo válido dentro de la ventana de atención de 24 h).
 * Ver docs/INTEGRACIONES.md.
 */
export function normalizePhone(phone: string): string | null {
  let digits = phone.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (digits.length === 9) digits = env.WHATSAPP_DEFAULT_COUNTRY_CODE + digits;
  return /^\d{10,15}$/.test(digits) ? digits : null;
}

export async function sendWhatsapp(opts: { to: string; text: string; templateName?: string | null; clientName?: string }) {
  if (!env.whatsappConfigured) throw new ChannelNotConfiguredError('WhatsApp no configurado (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID)');
  const to = normalizePhone(opts.to);
  if (!to) throw new Error(`Teléfono no válido para WhatsApp: ${opts.to}`);

  const payload = opts.templateName
    ? {
        messaging_product: 'whatsapp',
        to,
        type: 'template',
        template: {
          name: opts.templateName,
          language: { code: 'es' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: (opts.clientName ?? 'cliente').slice(0, 60) },
                { type: 'text', text: opts.text.replace(/\s*\n+\s*/g, ' ').slice(0, 1000) },
              ],
            },
          ],
        },
      }
    : { messaging_product: 'whatsapp', to, type: 'text', text: { body: opts.text.slice(0, 4096) } };

  const res = await fetch(`https://graph.facebook.com/${env.WHATSAPP_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message: string } };
  if (!res.ok) throw new Error(`WhatsApp API ${res.status}: ${json.error?.message ?? 'error desconocido'}`);
  return json.messages?.[0]?.id ?? null;
}
