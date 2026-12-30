import { collection, doc, getDoc, getDocs, limit, orderBy, query, Timestamp, type DocumentReference } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx } from '../core/context';
import { nowIso, plain, ref } from '../core/db';
import { badRequest, notFound } from '../core/errors';
import { optStr, parse } from '../core/http';
import { FileResult, Router } from '../core/router';
import { batched, transact } from '../core/tx';
import { getDevice, saveDevice } from './devices';
import { deleteFile, getFileMeta, loadFile, setFilePublic } from './files';
import { runMaintenance } from './processor';
import { audit } from './shared';
import { docToTicket, saveTicket } from './tickets-core';

const PROTECTED_KINDS = ['FIRMA_ENTREGA', 'FIRMA_RECEPCION', 'LOGO'];

/** Refleja en la ficha (ticket o equipo) el cambio de un adjunto. */
async function updateOwner(ctx: Ctx, meta: { id: string; ticketId: string | null; deviceId: string | null }, change: ((a: any) => any) | null) {
  if (meta.ticketId) {
    await transact(ctx, async (t) => {
      const s = await t.get(doc(ctx.db, 'tickets', meta.ticketId!));
      if (!s.exists()) return;
      const tk = docToTicket(s);
      tk.attachments = change ? tk.attachments.map((a) => (a.id === meta.id ? change(a) : a)) : tk.attachments.filter((a) => a.id !== meta.id);
      saveTicket(t, ctx, tk);
    });
  } else if (meta.deviceId) {
    const d = await getDevice(ctx, meta.deviceId).catch(() => null);
    if (!d) return;
    d.attachments = change ? d.attachments.map((a) => (a.id === meta.id ? change(a) : a)) : d.attachments.filter((a) => a.id !== meta.id);
    await batched(ctx, (w) => saveDevice(w, ctx, d));
  }
}

export function registerFiles(r: Router) {
  /** Descarga de un archivo. Las reglas de Firestore deciden quién puede leerlo. */
  r.get('/files/:id', { access: 'public' }, async ({ ctx, params }) => {
    const { blob, meta } = await loadFile(ctx, params.id!);
    return new FileResult(blob, meta.filename);
  });

  r.patch('/files/:id', { perms: ['tickets.update', 'tech.work', 'devices.update'] }, async ({ ctx, params, body }) => {
    const data = parse(z.object({ caption: optStr(250), isPublic: z.boolean().optional() }), body);
    const clean = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) as { caption?: string | null; isPublic?: boolean };
    const meta = await setFilePublic(ctx, params.id!, clean);
    await updateOwner(ctx, meta, (a) => ({ ...a, ...clean }));
    return meta;
  });

  r.delete('/files/:id', { perms: ['tickets.update', 'tech.work', 'devices.update'] }, async ({ ctx, params }) => {
    const meta = await getFileMeta(ctx, params.id!);
    if (PROTECTED_KINDS.includes(meta.kind)) throw badRequest('Las firmas y el logotipo no pueden eliminarse desde aquí');
    await updateOwner(ctx, meta, null);
    await deleteFile(ctx, meta.id);
    await audit(ctx, { action: 'ELIMINAR_ARCHIVO', entity: meta.ticketId ? 'Ticket' : 'Device', entityId: meta.ticketId ?? meta.deviceId, summary: meta.filename });
  });
}

// ───────────────────────── Copias de seguridad ─────────────────────────

/** Colecciones incluidas en la copia, con sus subcolecciones. */
const BACKUP: { name: string; sub?: string[]; optional?: boolean }[] = [
  { name: 'config' },
  { name: 'public' },
  { name: 'meta' },
  { name: 'templates' },
  { name: 'counters' },
  { name: 'users' },
  { name: 'clients' },
  { name: 'portalClients' },
  { name: 'devices' },
  { name: 'portalDevices' },
  { name: 'tickets', sub: ['activities'] },
  { name: 'tracking', sub: ['messages'] },
  { name: 'quotes' },
  { name: 'portalQuotes' },
  { name: 'intakeLinks' },
  { name: 'intakeForms' },
  { name: 'submissions' },
  { name: 'inbox' },
  { name: 'outbox' },
  { name: 'audit' },
  { name: 'ticketIndex' },
  { name: 'quoteIndex' },
  { name: 'clientIndex' },
  { name: 'deviceIndex' },
  { name: 'backups' },
  { name: 'files', sub: ['chunks'], optional: true },
];

/**
 * Valor tal como se guarda en la copia: las fechas de Firestore (Timestamp) se escriben como
 * `{"$fecha": "ISO"}` para que el script de restauración (scripts/restaurar-copia.mjs) las vuelva
 * a crear con su tipo; las reglas de seguridad comparan algunas con la hora del servidor.
 */
function encode(v: unknown): unknown {
  if (v instanceof Timestamp) return { $fecha: v.toDate().toISOString() };
  if (Array.isArray(v)) return v.map(encode);
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]));
  }
  return v;
}

async function dumpCollection(path: string[], subs: string[] = []) {
  return async (ctx: Ctx) => {
    const snap = await getDocs(collection(ctx.db, path[0]!, ...path.slice(1)));
    const out: Record<string, unknown> = {};
    for (const d of snap.docs) {
      const row: Record<string, unknown> = { data: encode(d.data()) };
      for (const s of subs) {
        const ss = await getDocs(collection(ctx.db, ...(path as [string]), d.id, s));
        if (ss.size) row[s] = Object.fromEntries(ss.docs.map((x) => [x.id, encode(x.data())]));
      }
      out[d.id] = row;
    }
    return out;
  };
}

export function registerBackups(r: Router) {
  const perms = { perms: ['backups.manage' as const] };

  r.get('/backups', perms, async ({ ctx }) => {
    const snap = await getDocs(query(collection(ctx.db, 'backups'), orderBy('createdAt', 'desc'), limit(200)));
    return snap.docs.map((d) => plain({ ...d.data(), id: d.id }));
  });

  /**
   * Exporta todos los datos a un archivo JSON que se descarga en el equipo de quien la crea.
   * Los códigos de acceso a dispositivos no se incluyen (son temporales y especialmente sensibles).
   */
  r.post('/backups', perms, async ({ ctx, user, body }) => {
    const { includeFiles } = parse(z.object({ includeFiles: z.boolean().default(true) }), body ?? {});
    const started = Date.now();
    const data: Record<string, unknown> = {};
    let docs = 0;
    for (const c of BACKUP) {
      if (c.optional && !includeFiles) continue;
      const rows = await (await dumpCollection([c.name], c.sub))(ctx);
      data[c.name] = rows;
      docs += Object.keys(rows).length;
    }
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const filename = `satgest-copia-${stamp}.json`;
    const json = JSON.stringify({ format: 'satgest-firestore', version: 2, createdAt: nowIso(), createdBy: user.email, projectId: ctx.options.projectId, includeFiles, collections: data });
    const blob = new Blob([json], { type: 'application/json' });
    const id = doc(collection(ctx.db, 'backups')).id;
    await batched(ctx, (w) =>
      w.set(ref(ctx, 'backups', id), {
        filename,
        status: 'COMPLETADA',
        sizeBytes: blob.size,
        documents: docs,
        includeFiles,
        automatic: false,
        durationMs: Date.now() - started,
        createdBy: { id: user.id, name: user.name },
        createdAt: nowIso(),
      }),
    );
    await audit(ctx, { action: 'COPIA_SEGURIDAD', entity: 'Backup', entityId: id, summary: `${filename} · ${docs} documentos` });
    return new FileResult(blob, filename);
  });

  r.delete('/backups/:id', perms, async ({ ctx, params }) => {
    const s = await getDoc(doc(ctx.db, 'backups', params.id!));
    if (!s.exists()) throw notFound('Copia de seguridad');
    await batched(ctx, (w) => w.delete(s.ref as DocumentReference));
    await audit(ctx, { action: 'ELIMINAR_COPIA', entity: 'Backup', entityId: s.id, summary: s.data().filename as string });
  });

  /** Ejecuta ya las tareas automáticas (caducidad de presupuestos, plazos, borrado de códigos). */
  r.get('/maintenance', { perms: ['settings.manage'] }, async ({ ctx }) => {
    const s = await getDoc(doc(ctx.db, 'meta', 'maintenance'));
    return s.exists() ? plain(s.data()) : { lastRunAt: null, result: null };
  });
  r.post('/maintenance/run', { perms: ['settings.manage'] }, async ({ ctx }) => (await runMaintenance(ctx, true)) ?? {});
}
