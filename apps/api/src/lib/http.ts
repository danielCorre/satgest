import type { Request } from 'express';
import { z } from 'zod';
import { badRequest } from './errors.js';

/** Valida con Zod y lanza 400 con el detalle de los campos erróneos. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join('.') || '_';
      if (!fields[key]) fields[key] = issue.message;
    }
    throw badRequest('Datos no válidos', { fields });
  }
  return result.data;
}

export const body = <S extends z.ZodType>(req: Request, schema: S) => parse(schema, req.body ?? {});
export const query = <S extends z.ZodType>(req: Request, schema: S) => parse(schema, req.query ?? {});

/** Parámetro de ruta obligatorio como string. */
export const param = (req: Request, name: string): string => {
  const v = req.params[name];
  if (typeof v !== 'string' || !v) throw badRequest(`Parámetro ${name} no válido`);
  return v;
};

// ── Esquemas reutilizables ──

/** Cadena opcional: '' → null, recorta espacios. */
export const optStr = (max = 500) =>
  z.preprocess(
    (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v),
    z.string().max(max).nullable().optional(),
  );

export const reqStr = (max = 500, msg = 'Campo obligatorio') =>
  z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().min(1, msg).max(max));

export const optEmail = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toLowerCase()) : v),
  z.string().email('Correo electrónico no válido').max(200).nullable().optional(),
);

export const optDate = z.preprocess(
  (v) => (v === '' || v === undefined ? undefined : v === null ? null : v),
  z.coerce.date().nullable().optional(),
);

export const money = z.coerce.number().min(-9999999).max(9999999);
export const percent = z.coerce.number().min(0).max(100);

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  q: z.string().trim().max(200).optional(),
  sort: z.string().max(50).optional(),
  dir: z.enum(['asc', 'desc']).default('desc'),
});

export const pageArgs = (p: { page: number; pageSize: number }) => ({ skip: (p.page - 1) * p.pageSize, take: p.pageSize });

export const paged = <T>(items: T[], total: number, p: { page: number; pageSize: number }) => ({
  items,
  total,
  page: p.page,
  pageSize: p.pageSize,
  pages: Math.max(1, Math.ceil(total / p.pageSize)),
});

/** Lista separada por comas en query (?status=A,B) → array validado. */
export const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v ? v.split(',') : Array.isArray(v) ? v : undefined),
    z.array(z.enum(values)).optional(),
  );

export const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? null;
export const userAgent = (req: Request) => (req.headers['user-agent'] ?? '').slice(0, 300) || null;
