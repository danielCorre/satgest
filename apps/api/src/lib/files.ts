import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { badRequest } from './errors.js';
import { prisma, type Tx } from './prisma.js';
import { storage } from './storage/index.js';
import type { AttachmentKind } from '../generated/prisma/enums.js';

export const MAX_UPLOAD_MB = 15;

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_MB * 1024 * 1024, files: 10 },
});

/** Detección del tipo real por "magic bytes" (no se confía en la extensión ni en el Content-Type). */
export function detectMime(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  return null;
}

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

interface SaveOptions {
  kind: AttachmentKind;
  ticketId?: string | null;
  deviceId?: string | null;
  isPublic?: boolean;
  caption?: string | null;
  uploadedById?: string | null;
  imagesOnly?: boolean;
}

/**
 * Procesa y guarda un archivo:
 *  - valida el tipo real,
 *  - normaliza imágenes (orientación EXIF, máx. 2000 px) y elimina metadatos (GPS, cámara...),
 *  - calcula SHA-256 para integridad,
 *  - registra el adjunto en BD.
 */
export async function saveFile(
  input: { buffer: Buffer; originalname: string },
  opts: SaveOptions,
  tx?: Tx,
) {
  let data = input.buffer;
  let mime = detectMime(data);
  if (!mime) throw badRequest('Tipo de archivo no permitido. Formatos admitidos: JPG, PNG, WEBP y PDF.');
  if (opts.imagesOnly && !IMAGE_TYPES.has(mime)) throw badRequest('Solo se admiten imágenes (JPG, PNG, WEBP).');

  let filename = input.originalname.replace(/[^\w.\- ()áéíóúñÁÉÍÓÚÑ]/g, '_').slice(0, 150) || 'archivo';
  if (IMAGE_TYPES.has(mime)) {
    const keepPng = mime === 'image/png' && (opts.kind === 'FIRMA_ENTREGA' || opts.kind === 'FIRMA_RECEPCION' || opts.kind === 'LOGO');
    const pipeline = sharp(data, { failOn: 'error' }).rotate().resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true });
    if (keepPng) {
      data = await pipeline.png().toBuffer();
    } else {
      data = await pipeline.jpeg({ quality: 85, mozjpeg: true }).toBuffer();
      mime = 'image/jpeg';
      filename = filename.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg';
    }
  }

  const ext = mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : 'jpg';
  const now = new Date();
  const key = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.${ext}`;
  await storage.put(key, data, mime);

  const db = tx ?? prisma;
  return db.attachment.create({
    data: {
      kind: opts.kind,
      ticketId: opts.ticketId ?? null,
      deviceId: opts.deviceId ?? null,
      filename,
      storageKey: key,
      mimeType: mime,
      size: data.length,
      sha256: crypto.createHash('sha256').update(data).digest('hex'),
      caption: opts.caption ?? null,
      isPublic: opts.isPublic ?? false,
      uploadedById: opts.uploadedById ?? null,
    },
  });
}

/** Guarda una imagen enviada como data URL (firma dibujada en pantalla). */
export async function saveDataUrl(dataUrl: string, opts: SaveOptions, tx?: Tx) {
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) throw badRequest('Firma no válida');
  const buffer = Buffer.from(match[2]!, 'base64');
  if (buffer.length > 2 * 1024 * 1024) throw badRequest('La firma es demasiado grande');
  return saveFile({ buffer, originalname: `firma.${match[1] === 'png' ? 'png' : 'jpg'}` }, opts, tx);
}

export async function deleteAttachment(id: string) {
  const att = await prisma.attachment.delete({ where: { id } });
  await storage.delete(att.storageKey).catch(() => undefined);
  return att;
}
