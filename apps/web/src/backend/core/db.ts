import { collection, doc, getDoc, Timestamp, type DocumentReference } from 'firebase/firestore';
import type { Ctx } from './context';

export const nowIso = () => new Date().toISOString();
export const iso = (d: Date | string | null | undefined) => (d ? (d instanceof Date ? d.toISOString() : new Date(d).toISOString()) : null);
export const DAY = 86_400_000;

/** Convierte Timestamps de Firestore en cadenas ISO (lo que espera la interfaz). */
export function plain<T>(v: T): T {
  if (v instanceof Timestamp) return v.toDate().toISOString() as T;
  if (Array.isArray(v)) return v.map(plain) as T;
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) as T;
  }
  return v;
}

export const ref = (ctx: Ctx, path: string, ...segments: string[]) => doc(ctx.db, path, ...segments);
export const col = (ctx: Ctx, path: string, ...segments: string[]) => collection(ctx.db, path, ...segments);
/** Identificador nuevo con el formato de Firestore (20 caracteres). */
export const newId = (ctx: Ctx, colName = 'ids') => doc(collection(ctx.db, colName)).id;

export async function read<T>(r: DocumentReference): Promise<T | null> {
  const s = await getDoc(r);
  return s.exists() ? (plain({ id: s.id, ...s.data() }) as T) : null;
}

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
/** Código legible sin caracteres ambiguos (0/O, 1/I). */
export function randomCode(len = 10) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}
/** Token aleatorio apto para URL. */
export function randomToken(bytes = 18) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Fragmento estable 0..n-1 para repartir un índice resumen en varios documentos. */
export function shardOf(id: string, n: number) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return String(h % n);
}

const pad = (n: number, len: number) => String(n).padStart(len, '0');
export const ticketNumber = (year: number, seq: number) => `SAT-${year}-${pad(seq, 5)}`;
export const quoteNumber = (year: number, seq: number) => `PRE-${year}-${pad(seq, 5)}`;
export const clientCode = (seq: number) => `CLI-${pad(seq, 6)}`;
/** Fragmento trimestral del índice de tickets y presupuestos: 2026-Q4. */
export const quarterKey = (d: string | Date) => {
  const x = new Date(d);
  return `${x.getUTCFullYear()}-Q${Math.floor(x.getUTCMonth() / 3) + 1}`;
};

/** Elimina las claves con valor undefined (Firestore no las admite en arrays). */
export function compact<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** JSON con las claves ordenadas, para comparar objetos venidos de Firestore. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
