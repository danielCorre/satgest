import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { expectStatus, loginAdmin, type Session } from './helpers.js';

let admin: Session;
beforeAll(async () => {
  admin = await loginAdmin();
  await fs.mkdir(env.backupDir, { recursive: true });
});

/** Nombre de copia único (marca de tiempo aleatoria en el pasado) y archivo con fecha antigua. */
async function fakeBackupFile(suffix = '') {
  const d = new Date(Date.UTC(2020, 0, 1) + Math.floor(Math.random() * 3e11));
  const name = `satgest-${d.toISOString().replace(/[:.]/g, '-').slice(0, 19)}${suffix}.tar.gz`;
  const file = path.join(env.backupDir, name);
  await fs.writeFile(file, 'contenido de prueba');
  const old = new Date(Date.now() - 3600_000);
  await fs.utimes(file, old, old);
  return { name, at: d };
}

describe('conciliación de copias de seguridad (p. ej. tras restaurar)', () => {
  it('completa la copia que quedó «en curso» y registra las que solo están en disco', async () => {
    const stuck = await fakeBackupFile();
    await prisma.backup.create({ data: { filename: stuck.name, method: 'pg_dump', status: 'EN_CURSO' } });
    const orphan = await fakeBackupFile('-auto');

    const list = expectStatus(await admin.get('/backups'), 200) as { filename: string; status: string; size: number; automatic: boolean; createdAt: string }[];
    const s = list.find((b) => b.filename === stuck.name)!;
    expect(s.status).toBe('COMPLETADA');
    expect(s.size).toBeGreaterThan(0);
    const o = list.find((b) => b.filename === orphan.name)!;
    expect(o).toBeTruthy();
    expect(o.status).toBe('COMPLETADA');
    expect(o.automatic).toBe(true);
    expect(new Date(o.createdAt).getTime()).toBe(Math.floor(orphan.at.getTime() / 1000) * 1000);
  });

  it('marca como error la copia cuyo archivo ya no existe', async () => {
    const gone = await fakeBackupFile();
    const rec = await prisma.backup.create({ data: { filename: gone.name, method: 'pg_dump', status: 'COMPLETADA', size: 10 } });
    await fs.rm(path.join(env.backupDir, gone.name));
    expectStatus(await admin.get('/backups'), 200);
    const after = await prisma.backup.findUniqueOrThrow({ where: { id: rec.id } });
    expect(after.status).toBe('ERROR');
    expect((await admin.get(`/backups/${rec.id}/download`)).status).toBe(404);
  });
});
