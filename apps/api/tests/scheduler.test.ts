import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { runScheduledJobs, SCHEDULER_LOCK_ID } from '../src/jobs/scheduler.js';

const other = new pg.Client({ connectionString: env.DATABASE_URL });
let backupAutoEnabled = false;

beforeAll(async () => {
  await other.connect();
  // Sin copia automática para que la ronda no dependa de la hora del día.
  const company = await prisma.companySettings.findFirstOrThrow();
  backupAutoEnabled = company.backupAutoEnabled;
  await prisma.companySettings.update({ where: { id: company.id }, data: { backupAutoEnabled: false } });
});

afterAll(async () => {
  await other.end();
  const company = await prisma.companySettings.findFirstOrThrow();
  await prisma.companySettings.update({ where: { id: company.id }, data: { backupAutoEnabled } });
});

const tryLock = async () => (await other.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS locked', [SCHEDULER_LOCK_ID])).rows[0]!.locked;
const unlock = () => other.query('SELECT pg_advisory_unlock($1)', [SCHEDULER_LOCK_ID]);

describe('tareas programadas con varias instancias', () => {
  it('no ejecuta la ronda mientras otra instancia tiene el bloqueo', async () => {
    expect(await tryLock()).toBe(true);
    try {
      expect(await runScheduledJobs()).toBe(false);
    } finally {
      await unlock();
    }
  });

  it('ejecuta la ronda y libera el bloqueo al terminar', async () => {
    expect(await runScheduledJobs()).toBe(true);
    // Otra instancia puede tomar el bloqueo justo después: no queda retenido en ninguna conexión.
    expect(await tryLock()).toBe(true);
    await unlock();
    expect(await runScheduledJobs()).toBe(true);
  });
});
