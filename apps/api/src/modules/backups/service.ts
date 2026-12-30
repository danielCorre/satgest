import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { prisma } from '../../lib/prisma.js';

const exec = promisify(execFile);

/** URL de conexión apta para pg_dump (sin parámetros propios de Prisma). */
function pgUrl() {
  const url = new URL(env.DATABASE_URL);
  url.searchParams.delete('schema');
  url.searchParams.delete('connection_limit');
  url.searchParams.delete('pool_timeout');
  return url.toString();
}

/**
 * Copia de seguridad completa: volcado de PostgreSQL (formato custom de pg_dump) y, con
 * almacenamiento local, los archivos (fotos, firmas, documentos), empaquetados en .tar.gz.
 * Restauración: ver docs/OPERACION.md.
 */
export async function createBackup(userId: string | null, automatic = false) {
  await fs.mkdir(env.backupDir, { recursive: true, mode: 0o750 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `satgest-${stamp}${automatic ? '-auto' : ''}.tar.gz`;
  const record = await prisma.backup.create({ data: { filename, method: 'pg_dump', automatic, createdById: userId } });
  const workDir = await fs.mkdtemp(path.join(env.backupDir, '.tmp-'));
  try {
    await exec(env.PG_DUMP_PATH, ['--format=custom', '--no-owner', '--no-privileges', `--file=${path.join(workDir, 'database.dump')}`, pgUrl()], { maxBuffer: 1024 * 1024 * 50 });
    await fs.writeFile(
      path.join(workDir, 'manifest.json'),
      JSON.stringify({ app: 'SATGest', createdAt: new Date().toISOString(), storageDriver: env.STORAGE_DRIVER, includesFiles: env.STORAGE_DRIVER === 'local' }, null, 2),
    );
    const args = ['-czf', path.join(env.backupDir, filename), '-C', workDir, 'database.dump', 'manifest.json'];
    if (env.STORAGE_DRIVER === 'local') {
      await fs.mkdir(env.storageDir, { recursive: true });
      args.push('-C', path.dirname(env.storageDir), path.basename(env.storageDir));
    }
    await exec('tar', args, { maxBuffer: 1024 * 1024 * 10 });
    const stat = await fs.stat(path.join(env.backupDir, filename));
    return await prisma.backup.update({ where: { id: record.id }, data: { status: 'COMPLETADA', size: stat.size } });
  } catch (err) {
    logger.error({ err }, 'Error creando copia de seguridad');
    return prisma.backup.update({ where: { id: record.id }, data: { status: 'ERROR', error: (err as Error).message.slice(0, 2000) } });
  } finally {
    await fs.rm(workDir, { recursive: true, force: true });
  }
}

export function backupPath(filename: string) {
  const full = path.resolve(env.backupDir, filename);
  if (!full.startsWith(path.resolve(env.backupDir) + path.sep)) throw new Error('Ruta no válida');
  return full;
}

export async function deleteBackup(id: string) {
  const b = await prisma.backup.delete({ where: { id } });
  await fs.rm(backupPath(b.filename), { force: true });
  return b;
}

const BACKUP_FILE = /^satgest-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(-auto)?\.tar\.gz$/;
/** Una copia sin archivo tras este tiempo se considera interrumpida. */
const STALE_MS = 6 * 3600_000;
/** Un archivo que no cambia desde hace este tiempo ya no se está escribiendo. */
const SETTLED_MS = 2 * 60_000;

/**
 * Concilia los registros con los archivos del directorio de copias. Hace falta tras restaurar una
 * copia (la base restaurada guarda su propio registro «en curso» y no conoce las copias posteriores)
 * y si una copia se interrumpió (por ejemplo, por un reinicio del servidor).
 */
export async function reconcileBackups() {
  let names: string[];
  try {
    names = (await fs.readdir(env.backupDir)).filter((f) => BACKUP_FILE.test(f));
  } catch {
    return; // directorio inexistente o inaccesible: no se toca nada
  }
  const now = Date.now();
  const files = new Map<string, { size: number; mtime: number }>();
  for (const n of names) {
    const st = await fs.stat(path.join(env.backupDir, n)).catch(() => null);
    if (st?.isFile()) files.set(n, { size: st.size, mtime: st.mtimeMs });
  }
  const records = await prisma.backup.findMany({ select: { id: true, filename: true, status: true, createdAt: true } });
  for (const r of records) {
    const f = files.get(r.filename);
    if (r.status === 'EN_CURSO') {
      if (f && f.size > 0 && now - f.mtime > SETTLED_MS) {
        await prisma.backup.update({ where: { id: r.id }, data: { status: 'COMPLETADA', size: f.size } });
      } else if (!f && now - r.createdAt.getTime() > STALE_MS) {
        await prisma.backup.update({ where: { id: r.id }, data: { status: 'ERROR', error: 'Copia interrumpida: no se generó el archivo' } });
      }
    } else if (r.status === 'COMPLETADA' && !f) {
      await prisma.backup.update({ where: { id: r.id }, data: { status: 'ERROR', error: 'El archivo ya no está en el directorio de copias del servidor' } });
    }
  }
  const known = new Set(records.map((r) => r.filename));
  for (const [name, f] of files) {
    if (known.has(name) || now - f.mtime <= SETTLED_MS) continue;
    const m = BACKUP_FILE.exec(name)!;
    await prisma.backup.create({
      data: { filename: name, size: f.size, status: 'COMPLETADA', method: 'pg_dump', automatic: Boolean(m[5]), createdAt: new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) },
    });
  }
}

/** Conserva solo las N copias automáticas más recientes. */
export async function pruneAutomaticBackups(keep: number) {
  const old = await prisma.backup.findMany({ where: { automatic: true }, orderBy: { createdAt: 'desc' }, skip: keep });
  for (const b of old) await deleteBackup(b.id);
}
