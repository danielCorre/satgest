import fs from 'node:fs/promises';
import path from 'node:path';
import type { S3Client } from '@aws-sdk/client-s3';
import { env } from '../../config/env.js';

/**
 * Almacenamiento privado de archivos. Nunca se exponen como estáticos: se sirven a través de
 * /api/files/:id tras comprobar permisos.
 */
export interface StorageDriver {
  put(key: string, data: Buffer, mimeType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}

class LocalStorage implements StorageDriver {
  constructor(private root: string) {}

  private resolve(key: string) {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new Error('Ruta de almacenamiento no válida');
    return full;
  }

  async put(key: string, data: Buffer) {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true, mode: 0o750 });
    await fs.writeFile(full, data, { mode: 0o640 });
  }

  async get(key: string) {
    return fs.readFile(this.resolve(key));
  }

  async delete(key: string) {
    await fs.rm(this.resolve(key), { force: true });
  }
}

/**
 * Driver S3 compatible (AWS S3, MinIO, Cloudflare R2, Wasabi...). Variables S3_* en docs/INTEGRACIONES.md.
 * El SDK se carga solo si se usa este driver. El cifrado en reposo lo aplica el proveedor
 * (AWS S3 cifra todos los objetos nuevos por defecto); el bucket debe ser privado.
 */
class S3Storage implements StorageDriver {
  private clientPromise: Promise<{ client: S3Client; mod: typeof import('@aws-sdk/client-s3') }> | null = null;

  private async s3() {
    if (!this.clientPromise) {
      if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) {
        throw new Error('Almacenamiento S3 sin configurar: defina S3_BUCKET, S3_ACCESS_KEY_ID y S3_SECRET_ACCESS_KEY');
      }
      this.clientPromise = import('@aws-sdk/client-s3').then((mod) => ({
        mod,
        client: new mod.S3Client({
          region: env.S3_REGION ?? 'auto',
          endpoint: env.S3_ENDPOINT,
          forcePathStyle: Boolean(env.S3_ENDPOINT),
          credentials: { accessKeyId: env.S3_ACCESS_KEY_ID!, secretAccessKey: env.S3_SECRET_ACCESS_KEY! },
        }),
      }));
    }
    return this.clientPromise;
  }

  async put(key: string, data: Buffer, mimeType: string) {
    const { client, mod } = await this.s3();
    await client.send(new mod.PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: data, ContentType: mimeType }));
  }

  async get(key: string) {
    const { client, mod } = await this.s3();
    const out = await client.send(new mod.GetObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
    if (!out.Body) throw new Error(`Objeto vacío en S3: ${key}`);
    return Buffer.from(await out.Body.transformToByteArray());
  }

  async delete(key: string) {
    const { client, mod } = await this.s3();
    await client.send(new mod.DeleteObjectCommand({ Bucket: env.S3_BUCKET, Key: key }));
  }
}

export const storage: StorageDriver = env.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage(env.storageDir);
