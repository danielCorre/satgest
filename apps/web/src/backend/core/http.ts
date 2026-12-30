import { z } from 'zod';
import { badRequest } from './errors';

/** Valida con Zod y lanza 400 con el detalle de los campos erróneos. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join('.') || '_';
      if (!fields[key]) fields[key] = issue.message;
    }
    throw badRequest('Datos no válidos', fields);
  }
  return result.data;
}

/** Cadena opcional: '' → null, recorta espacios. */
export const optStr = (max = 500) =>
  z.preprocess((v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim()) : v), z.string().max(max).nullable().optional());

export const reqStr = (max = 500, msg = 'Campo obligatorio') =>
  z.preprocess((v) => (typeof v === 'string' ? v.trim() : v), z.string().min(1, msg).max(max));

export const optEmail = z.preprocess(
  (v) => (typeof v === 'string' ? (v.trim() === '' ? null : v.trim().toLowerCase()) : v),
  z.string().email('Correo electrónico no válido').max(200).nullable().optional(),
);

export const optDate = z.preprocess((v) => (v === '' || v === undefined ? undefined : v === null ? null : v), z.coerce.date().nullable().optional());

export const money = z.coerce.number().min(-9999999).max(9999999);
export const percent = z.coerce.number().min(0).max(100);

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  q: z.string().trim().max(200).optional(),
  sort: z.string().max(50).optional(),
  dir: z.enum(['asc', 'desc']).default('desc'),
});
export type Pagination = z.infer<typeof paginationSchema>;

export const paged = <T>(all: T[], p: { page: number; pageSize: number }) => ({
  items: all.slice((p.page - 1) * p.pageSize, p.page * p.pageSize),
  total: all.length,
  page: p.page,
  pageSize: p.pageSize,
  pages: Math.max(1, Math.ceil(all.length / p.pageSize)),
});

/** Lista separada por comas en query (?status=A,B) → array validado. */
export const csvEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((v) => (typeof v === 'string' && v ? v.split(',') : Array.isArray(v) ? v : undefined), z.array(z.enum(values)).optional());

/** Texto normalizado para búsquedas: minúsculas y sin tildes. */
export const norm = (s: string | null | undefined) =>
  (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** ¿Contiene `q` alguno de los textos? (sin distinguir mayúsculas ni tildes) */
export const matches = (q: string, ...texts: (string | null | undefined)[]) => {
  const n = norm(q.trim());
  if (!n) return true;
  return texts.some((t) => norm(t).includes(n));
};

/** Ordena una copia del array por la clave indicada (nulos al final). */
export function sortBy<T>(rows: T[], key: (r: T) => string | number | null | undefined, dir: 'asc' | 'desc' = 'asc'): T[] {
  const f = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x === y) return 0;
    if (x === null || x === undefined || x === '') return 1;
    if (y === null || y === undefined || y === '') return -1;
    return (x < y ? -1 : 1) * f;
  });
}
