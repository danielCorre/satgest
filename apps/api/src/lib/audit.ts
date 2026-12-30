import type { Request } from 'express';
import { logger } from './logger.js';
import { prisma, type Tx } from './prisma.js';
import { clientIp, userAgent } from './http.js';

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string | null;
  summary?: string;
  changes?: unknown;
  /** Usuario que realiza la acción cuando aún no hay sesión (p. ej. en el login). */
  actor?: { id: string; name: string; email: string };
}

const SENSITIVE = /password|accessCode|token|hash/i;

function scrub(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SENSITIVE.test(k) ? '[protegido]' : scrub(v)]),
    );
  }
  return value;
}

/** Diferencias entre dos objetos (solo claves de `after`). */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, v] of Object.entries(after)) {
    if (v === undefined) continue;
    const a = before[k];
    const norm = (x: unknown) => (x instanceof Date ? x.toISOString() : x && typeof x === 'object' && 'toNumber' in x ? (x as { toNumber(): number }).toNumber() : x);
    if (JSON.stringify(norm(a)) !== JSON.stringify(norm(v))) out[k] = { from: norm(a), to: norm(v) };
  }
  return out;
}

/** Registra una entrada de auditoría. No interrumpe la operación si falla. */
export async function audit(req: Request | null, entry: AuditEntry, tx?: Tx) {
  const db = tx ?? prisma;
  try {
    await db.auditLog.create({
      data: {
        userId: entry.actor?.id ?? req?.auth?.user.id ?? null,
        userLabel: entry.actor
          ? `${entry.actor.name} <${entry.actor.email}>`
          : req?.auth
            ? `${req.auth.user.name} <${req.auth.user.email}>`
            : null,
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        summary: entry.summary ?? null,
        changes: entry.changes === undefined ? undefined : (scrub(entry.changes) as object),
        ip: req ? clientIp(req) : null,
        userAgent: req ? userAgent(req) : null,
      },
    });
  } catch (err) {
    logger.error({ err, entry }, 'No se pudo registrar la auditoría');
  }
}
