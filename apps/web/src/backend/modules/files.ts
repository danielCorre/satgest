import { collection, doc, getDoc, getDocs, writeBatch } from 'firebase/firestore';
import type { Ctx } from '../core/context';
import { nowIso, plain } from '../core/db';
import { badRequest, notFound } from '../core/errors';
import type { Attachment } from './tickets-core';

/**
 * Archivos guardados en Firestore (el plan gratuito no incluye Cloud Storage):
 * `files/{id}` guarda los datos del archivo y `files/{id}/chunks/{n}` el contenido en base64,
 * en trozos de menos de 1 MB (límite de un documento). Las fotos se reducen en el navegador.
 */
export const MAX_FILE_MB = 5;
const CHUNK = 700_000;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export interface StoredFile extends Attachment {
  ticketId: string | null;
  deviceId: string | null;
  clientId: string | null;
  sha256: string;
  chunks: number;
}

/** Tipo real por «magic bytes» (no se confía en la extensión). */
function detectMime(b: Uint8Array): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  const ascii = (s: number, e: number) => String.fromCharCode(...b.subarray(s, e));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(0, 4) === '%PDF') return 'application/pdf';
  return null;
}

function toBase64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(b64: string) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Reduce la imagen (máx. 1600 px) y la vuelve a codificar: corrige la orientación y elimina metadatos (GPS, cámara…). */
async function normalizeImage(blob: Blob, keepPng: boolean): Promise<Blob | null> {
  if (typeof createImageBitmap === 'undefined' || typeof document === 'undefined') return null;
  try {
    const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const g = canvas.getContext('2d')!;
    if (!keepPng) {
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, canvas.width, canvas.height);
    }
    g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return await new Promise((res) => canvas.toBlob((b) => res(b), keepPng ? 'image/png' : 'image/jpeg', 0.82));
  } catch {
    throw badRequest('No se ha podido leer la imagen. Pruebe con otro archivo JPG o PNG.');
  }
}

export interface PreparedFile {
  bytes: Uint8Array;
  mimeType: string;
  filename: string;
}

export async function prepareFile(file: Blob, name: string, opts: { kind: string; imagesOnly?: boolean }): Promise<PreparedFile> {
  let bytes = new Uint8Array(await file.arrayBuffer());
  let mime = detectMime(bytes);
  if (!mime) throw badRequest('Tipo de archivo no permitido. Formatos admitidos: JPG, PNG, WEBP y PDF.');
  if (opts.imagesOnly && !IMAGE_TYPES.has(mime)) throw badRequest('Solo se admiten imágenes (JPG, PNG, WEBP).');
  let filename = name.replace(/[^\w.\- ()áéíóúñÁÉÍÓÚÑ]/g, '_').slice(0, 150) || 'archivo';
  if (IMAGE_TYPES.has(mime)) {
    const keepPng = mime === 'image/png' && ['FIRMA_ENTREGA', 'FIRMA_RECEPCION', 'LOGO'].includes(opts.kind);
    const out = await normalizeImage(new Blob([bytes], { type: mime }), keepPng);
    if (out) {
      bytes = new Uint8Array(await out.arrayBuffer());
      mime = keepPng ? 'image/png' : 'image/jpeg';
      if (!keepPng) filename = filename.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg';
    }
  }
  if (bytes.length > MAX_FILE_MB * 1024 * 1024) throw badRequest(`El archivo supera el máximo de ${MAX_FILE_MB} MB`);
  return { bytes, mimeType: mime, filename };
}

/** Firma dibujada en pantalla (data URL PNG/JPEG). */
export function dataUrlToBlob(dataUrl: string): Blob {
  const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) throw badRequest('No se ha podido leer la firma. Pulse «Borrar firma» y vuelva a firmar.');
  const bytes = fromBase64(m[2]!);
  if (bytes.length > 2 * 1024 * 1024) throw badRequest('La firma es demasiado grande');
  return new Blob([bytes], { type: `image/${m[1]}` });
}

async function sha256(bytes: Uint8Array) {
  const h = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Guarda el archivo (en un lote propio) y devuelve sus datos para enlazarlo al ticket o equipo. */
export async function storeFile(
  ctx: Ctx,
  f: PreparedFile,
  meta: { kind: string; ticketId?: string | null; deviceId?: string | null; clientId?: string | null; caption?: string | null; isPublic?: boolean },
): Promise<StoredFile> {
  const r = doc(collection(ctx.db, 'files'));
  const b64 = toBase64(f.bytes);
  const chunks = Math.max(1, Math.ceil(b64.length / CHUNK));
  const row: Omit<StoredFile, 'id'> = {
    kind: meta.kind,
    ticketId: meta.ticketId ?? null,
    deviceId: meta.deviceId ?? null,
    clientId: meta.clientId ?? null,
    filename: f.filename,
    mimeType: f.mimeType,
    size: f.bytes.length,
    sha256: await sha256(f.bytes),
    caption: meta.caption ?? null,
    isPublic: meta.isPublic ?? false,
    uploadedBy: ctx.user ? { name: ctx.user.name } : null,
    createdAt: nowIso(),
    chunks,
  };
  const b = writeBatch(ctx.db);
  b.set(r, row);
  for (let i = 0; i < chunks; i++) b.set(doc(ctx.db, 'files', r.id, 'chunks', String(i)), { data: b64.slice(i * CHUNK, (i + 1) * CHUNK), isPublic: row.isPublic });
  await b.commit();
  return { id: r.id, ...row };
}

export const attachmentOf = (f: StoredFile): Attachment => ({
  id: f.id,
  kind: f.kind,
  filename: f.filename,
  mimeType: f.mimeType,
  size: f.size,
  caption: f.caption,
  isPublic: f.isPublic,
  createdAt: f.createdAt,
  uploadedBy: f.uploadedBy,
});

export async function getFileMeta(ctx: Ctx, id: string): Promise<StoredFile> {
  const s = await getDoc(doc(ctx.db, 'files', id));
  if (!s.exists()) throw notFound('Archivo');
  return plain({ ...(s.data() as StoredFile), id: s.id });
}

export async function loadFile(ctx: Ctx, id: string): Promise<{ blob: Blob; meta: StoredFile }> {
  const meta = await getFileMeta(ctx, id);
  const parts = await Promise.all(Array.from({ length: meta.chunks }, (_, i) => getDoc(doc(ctx.db, 'files', id, 'chunks', String(i)))));
  const b64 = parts.map((p) => (p.data()?.data as string) ?? '').join('');
  return { blob: new Blob([fromBase64(b64) as BlobPart], { type: meta.mimeType }), meta };
}

export async function fileDataUrl(ctx: Ctx, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  try {
    const meta = await getFileMeta(ctx, id);
    const parts = await Promise.all(Array.from({ length: meta.chunks }, (_, i) => getDoc(doc(ctx.db, 'files', id, 'chunks', String(i)))));
    return `data:${meta.mimeType};base64,${parts.map((p) => (p.data()?.data as string) ?? '').join('')}`;
  } catch {
    return null;
  }
}

export async function deleteFile(ctx: Ctx, id: string) {
  const chunks = await getDocs(collection(ctx.db, 'files', id, 'chunks'));
  const b = writeBatch(ctx.db);
  chunks.forEach((c) => b.delete(c.ref));
  b.delete(doc(ctx.db, 'files', id));
  await b.commit();
}

/** Cambia la visibilidad para el cliente (también en los trozos, que comprueban las reglas). */
export async function setFilePublic(ctx: Ctx, id: string, data: { caption?: string | null; isPublic?: boolean }) {
  const meta = await getFileMeta(ctx, id);
  const b = writeBatch(ctx.db);
  b.update(doc(ctx.db, 'files', id), data);
  if (data.isPublic !== undefined) for (let i = 0; i < meta.chunks; i++) b.update(doc(ctx.db, 'files', id, 'chunks', String(i)), { isPublic: data.isPublic });
  await b.commit();
  return { ...meta, ...data };
}
