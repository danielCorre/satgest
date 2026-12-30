import fs from 'node:fs';
import { Router } from 'express';
import { audit } from '../../lib/audit.js';
import { notFound } from '../../lib/errors.js';
import { param } from '../../lib/http.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import { backupPath, createBackup, deleteBackup, reconcileBackups } from './service.js';

export const backupsRouter = Router();
backupsRouter.use(requirePermission('backups.manage'));

backupsRouter.get('/', async (_req, res) => {
  await reconcileBackups();
  res.json(await prisma.backup.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { createdBy: { select: { name: true } } } }));
});

backupsRouter.post('/', async (req, res) => {
  const b = await createBackup(req.auth!.user.id);
  await audit(req, { action: 'COPIA_SEGURIDAD', entity: 'Backup', entityId: b.id, summary: `${b.filename} · ${b.status}` });
  if (b.status !== 'COMPLETADA') {
    return res.status(500).json({ error: { message: `No se pudo crear la copia: ${b.error ?? 'error desconocido'}`, code: 'BACKUP_FAILED' }, backup: b });
  }
  res.status(201).json(b);
});

backupsRouter.get('/:id/download', async (req, res) => {
  const b = await prisma.backup.findUnique({ where: { id: param(req, 'id') } });
  if (!b || b.status !== 'COMPLETADA') throw notFound('Copia de seguridad');
  const file = backupPath(b.filename);
  if (!fs.existsSync(file)) throw notFound('Archivo de copia');
  await audit(req, { action: 'DESCARGAR_COPIA', entity: 'Backup', entityId: b.id, summary: b.filename });
  res.download(file, b.filename);
});

backupsRouter.delete('/:id', async (req, res) => {
  const b = await deleteBackup(param(req, 'id'));
  await audit(req, { action: 'ELIMINAR_COPIA', entity: 'Backup', entityId: b.id, summary: b.filename });
  res.json({ ok: true });
});
