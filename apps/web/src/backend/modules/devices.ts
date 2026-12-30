import { collection, doc, getDoc } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx } from '../core/context';
import { nowIso, plain, ref, shardOf } from '../core/db';
import { badRequest, conflict, notFound } from '../core/errors';
import { matches, optDate, optStr, paged, paginationSchema, parse, reqStr, sortBy } from '../core/http';
import { LiveIndex } from '../core/live';
import { can, FileResult, Router } from '../core/router';
import { batched, transact, type Writer } from '../core/tx';
import { exportRows } from './export';
import { attachmentOf, prepareFile, storeFile } from './files';
import type { StoredFile } from './files';
import { audit, diff, getCatalog, notifyClient } from './shared';
import { CLOSED_STATUSES, docToTicket, saveTicket, ticketIndex, type Attachment } from './tickets-core';

export interface DeviceDoc {
  id: string;
  clientId: string;
  client: { id: string; name: string; code: string; phone: string | null; email: string | null };
  categoryId: string;
  category: { id: string; name: string };
  brand: string;
  model: string;
  serialNumber: string | null;
  inventoryNumber: string | null;
  purchaseDate: string | null;
  physicalCondition: string | null;
  accessories: string | null;
  description: string | null;
  notes: string | null;
  active: boolean;
  attachments: Attachment[];
  createdAt: string;
  updatedAt: string;
}

export type DeviceSummary = Pick<DeviceDoc, 'id' | 'clientId' | 'categoryId' | 'brand' | 'model' | 'serialNumber' | 'inventoryNumber' | 'purchaseDate' | 'active' | 'createdAt'> & {
  client: { id: string; name: string; code: string };
  category: { id: string; name: string };
};

export const DEVICE_SHARDS = 8;
export const deviceIndex = (ctx: Ctx) => {
  if (!ctx.live.deviceIndex) ctx.live.deviceIndex = new LiveIndex<DeviceSummary>(ctx, 'deviceIndex') as never;
  return ctx.live.deviceIndex as unknown as LiveIndex<DeviceSummary>;
};

const summarize = (d: DeviceDoc): DeviceSummary => ({
  id: d.id,
  clientId: d.clientId,
  categoryId: d.categoryId,
  brand: d.brand,
  model: d.model,
  serialNumber: d.serialNumber,
  inventoryNumber: d.inventoryNumber,
  purchaseDate: d.purchaseDate,
  active: d.active,
  createdAt: d.createdAt,
  client: { id: d.client.id, name: d.client.name, code: d.client.code },
  category: d.category,
});

export function saveDevice(w: Writer, ctx: Ctx, d: DeviceDoc) {
  d.updatedAt = nowIso();
  const { id: _id, ...data } = d;
  w.set(ref(ctx, 'devices', d.id), data);
  deviceIndex(ctx).put(w, shardOf(d.id, DEVICE_SHARDS), d.id, summarize(d));
  // Lo que ve el cliente de su equipo en el portal (sin notas internas).
  w.set(ref(ctx, 'portalDevices', d.id), {
    clientId: d.clientId,
    category: d.category.name,
    brand: d.brand,
    model: d.model,
    serialNumber: d.serialNumber,
    inventoryNumber: d.inventoryNumber,
    purchaseDate: d.purchaseDate,
    createdAt: d.createdAt,
  });
}

export async function getDevice(ctx: Ctx, id: string): Promise<DeviceDoc> {
  const s = await getDoc(doc(ctx.db, 'devices', id));
  if (!s.exists()) throw notFound('Equipo');
  return plain({ ...(s.data() as DeviceDoc), id: s.id });
}

export const deviceSchema = z.object({
  clientId: reqStr(40, 'Seleccione el cliente'),
  categoryId: reqStr(40, 'Seleccione la categoría'),
  brand: reqStr(100, 'La marca es obligatoria'),
  model: reqStr(150, 'El modelo es obligatorio'),
  serialNumber: optStr(100),
  inventoryNumber: optStr(100),
  purchaseDate: optDate,
  physicalCondition: optStr(1000),
  accessories: optStr(1000),
  description: optStr(5000),
  notes: optStr(5000),
  active: z.boolean().optional(),
});

export async function categoryRef(ctx: Ctx, categoryId: string) {
  const cat = (await getCatalog(ctx)).categories.find((c) => c.id === categoryId);
  if (!cat) throw badRequest('Datos no válidos', { categoryId: 'Categoría no válida' });
  return { id: cat.id, name: cat.name };
}

/** Crea el equipo (en la escritura que se indique). */
export function buildDevice(
  ctx: Ctx,
  data: z.infer<typeof deviceSchema>,
  client: { id: string; name: string; code: string; phone: string | null; email: string | null },
  category: { id: string; name: string },
): DeviceDoc {
  const now = nowIso();
  return {
    id: doc(collection(ctx.db, 'devices')).id,
    clientId: client.id,
    client: { id: client.id, name: client.name, code: client.code, phone: client.phone, email: client.email },
    categoryId: category.id,
    category,
    brand: data.brand,
    model: data.model,
    serialNumber: data.serialNumber ?? null,
    inventoryNumber: data.inventoryNumber ?? null,
    purchaseDate: data.purchaseDate ? data.purchaseDate.toISOString() : null,
    physicalCondition: data.physicalCondition ?? null,
    accessories: data.accessories ?? null,
    description: data.description ?? null,
    notes: data.notes ?? null,
    active: data.active ?? true,
    attachments: [],
    createdAt: now,
    updatedAt: now,
  };
}

const listSchema = paginationSchema.extend({
  clientId: z.string().optional(),
  categoryId: z.string().optional(),
  export: z.enum(['csv', 'xlsx']).optional(),
});

export function registerDevices(r: Router) {
  r.get('/devices', { perms: ['devices.view'] }, async ({ ctx, query }) => {
    const q = parse(listSchema, query);
    const [devices, tickets] = await Promise.all([deviceIndex(ctx).all(), ticketIndex(ctx).all()]);
    let rows = devices.filter((d) => (!q.clientId || d.clientId === q.clientId) && (!q.categoryId || d.categoryId === q.categoryId));
    if (q.q) rows = rows.filter((d) => matches(q.q!, d.serialNumber, d.inventoryNumber, d.brand, d.model, d.client.name));
    rows = sortBy(rows, (d) => d.createdAt, 'desc').map((d) => ({ ...d, _count: { tickets: tickets.filter((t) => t.deviceId === d.id).length } }));
    if (q.export) {
      return exportRows(q.export, 'equipos', [
        { header: 'Cliente', value: (d) => d.client.name, width: 30 },
        { header: 'Categoría', value: (d) => d.category.name },
        { header: 'Marca', value: (d) => d.brand },
        { header: 'Modelo', value: (d) => d.model },
        { header: 'Nº serie', value: (d) => d.serialNumber },
        { header: 'Nº inventario', value: (d) => d.inventoryNumber },
        { header: 'Fecha de compra', value: (d) => (d.purchaseDate ? new Date(d.purchaseDate) : null) },
        { header: 'Intervenciones', value: (d) => (d as DeviceSummary & { _count: { tickets: number } })._count.tickets },
        { header: 'Alta', value: (d) => new Date(d.createdAt) },
      ], rows);
    }
    return paged(rows, q);
  });

  /** Búsqueda por número de serie para detectar equipos ya registrados durante la recepción. */
  r.get('/devices/lookup', { perms: ['devices.view'] }, async ({ ctx, query }) => {
    const { serial } = parse(z.object({ serial: z.string().trim().min(3).max(100) }), query);
    const s = serial.toLowerCase();
    return (await deviceIndex(ctx).all()).filter((d) => d.serialNumber?.toLowerCase() === s).slice(0, 5);
  });

  r.post('/devices', { perms: ['devices.create'] }, async ({ ctx, body }) => {
    const { notifyClient: notify, ...data } = parse(deviceSchema.extend({ notifyClient: z.boolean().default(false) }), body);
    const { getClient } = await import('./clients');
    const client = await getClient(ctx, data.clientId).catch(() => null);
    if (!client || client.anonymizedAt) throw badRequest('Cliente no válido');
    const device = buildDevice(ctx, data, client, await categoryRef(ctx, data.categoryId));
    await batched(ctx, async (w) => {
      saveDevice(w, ctx, device);
      if (notify) {
        await notifyClient(w, ctx, 'EQUIPO_REGISTRADO', {
          client,
          extra: { equipo: `${device.brand} ${device.model}`, equipo_serie: device.serialNumber ?? '-' },
        });
      }
    });
    await audit(ctx, { action: 'CREAR', entity: 'Device', entityId: device.id, summary: `${device.brand} ${device.model} · ${client.code}` });
    return device;
  });

  r.get('/devices/:id', { perms: ['devices.view'] }, async ({ ctx, params }) => {
    const device = await getDevice(ctx, params.id!);
    const own = sortBy((await ticketIndex(ctx).all()).filter((t) => t.deviceId === device.id), (t) => t.receivedAt, 'desc');
    // El diagnóstico y la solución están en la ficha completa (los técnicos solo pueden abrir las suyas).
    const full = await Promise.allSettled(own.map((t) => getDoc(doc(ctx.db, 'tickets', t.id))));
    const reports = new Map<string, { diagnosis: string | null; solution: string | null } | null>();
    full.forEach((f) => {
      if (f.status === 'fulfilled' && f.value.exists()) {
        const rep = f.value.data().technicalReport as { diagnosis: string | null; solution: string | null } | null;
        reports.set(f.value.id, rep ? { diagnosis: rep.diagnosis, solution: rep.solution } : null);
      }
    });
    return {
      ...device,
      attachments: sortBy(device.attachments, (a) => a.createdAt, 'desc'),
      warranties: sortBy(
        own.filter((t) => t.warranty).map((t) => ({ ...t.warranty!, ticket: { id: t.id, number: t.number } })),
        (w) => w.endDate,
        'desc',
      ),
      tickets: own.map((t) => ({
        id: t.id,
        number: t.number,
        status: t.status,
        receivedAt: t.receivedAt,
        deliveredAt: t.deliveredAt,
        problemDescription: t.problemDescription,
        outcome: t.outcome,
        isWarranty: t.isWarranty,
        assignedTech: t.assignedTech ? { name: t.assignedTech.name } : null,
        technicalReport: reports.get(t.id) ?? null,
      })),
    };
  });

  r.patch('/devices/:id', { perms: ['devices.update'] }, async ({ ctx, params, user, body }) => {
    const data = parse(deviceSchema.partial(), body);
    let newClient: Awaited<ReturnType<typeof import('./clients').getClient>> | null = null;
    const category = data.categoryId ? await categoryRef(ctx, data.categoryId) : null;
    const before = await getDevice(ctx, params.id!);
    if (data.clientId && data.clientId !== before.clientId) {
      if (!can(user, 'clients.update')) throw badRequest('No tiene permisos para cambiar el propietario del equipo');
      const { getClient } = await import('./clients');
      newClient = await getClient(ctx, data.clientId);
    }
    const device = await transact(ctx, async (t) => {
      const s = await t.get(doc(ctx.db, 'devices', params.id!));
      if (!s.exists()) throw notFound('Equipo');
      const d = plain({ ...(s.data() as DeviceDoc), id: s.id });
      for (const [k, v] of Object.entries(data)) {
        if (v === undefined) continue;
        (d as unknown as Record<string, unknown>)[k] = v instanceof Date ? v.toISOString() : v;
      }
      if (category) d.category = category;
      if (newClient) d.client = { id: newClient.id, name: newClient.name, code: newClient.code, phone: newClient.phone, email: newClient.email };
      saveDevice(t, ctx, d);
      return d;
    });
    await audit(ctx, { action: 'MODIFICAR', entity: 'Device', entityId: device.id, changes: diff(before as never, data as never) });
    // Los tickets abiertos llevan una copia de los datos del equipo.
    const open = (await ticketIndex(ctx).all()).filter((t) => t.deviceId === device.id && !CLOSED_STATUSES.includes(t.status));
    for (const o of open) {
      await transact(ctx, async (t) => {
        const s = await t.get(doc(ctx.db, 'tickets', o.id));
        if (!s.exists()) return;
        const tk = docToTicket(s);
        tk.device = { id: device.id, brand: device.brand, model: device.model, serialNumber: device.serialNumber, inventoryNumber: device.inventoryNumber, categoryId: device.categoryId, category: device.category };
        saveTicket(t, ctx, tk, { touch: false });
      }).catch(() => undefined);
    }
    return device;
  });

  r.delete('/devices/:id', { perms: ['devices.delete'] }, async ({ ctx, params }) => {
    const used = (await ticketIndex(ctx).all()).some((t) => t.deviceId === params.id);
    if (used) throw conflict('El equipo tiene intervenciones registradas y no puede eliminarse. Puede marcarlo como inactivo.');
    const device = await getDevice(ctx, params.id!);
    const { deleteFile } = await import('./files');
    for (const a of device.attachments) await deleteFile(ctx, a.id).catch(() => undefined);
    await batched(ctx, (w) => {
      w.delete(ref(ctx, 'devices', device.id));
      w.delete(ref(ctx, 'portalDevices', device.id));
      deviceIndex(ctx).put(w, shardOf(device.id, DEVICE_SHARDS), device.id, null);
    });
    await audit(ctx, { action: 'ELIMINAR', entity: 'Device', entityId: device.id });
  });

  r.post('/devices/:id/photos', { perms: ['devices.update', 'devices.create'] }, async ({ ctx, params, body }) => {
    const { files, fields } = body as { files: File[]; fields: Record<string, string> };
    if (!files?.length) throw badRequest('No se ha recibido ningún archivo');
    const device = await getDevice(ctx, params.id!);
    const caption = fields?.caption?.trim() || null;
    const saved: StoredFile[] = [];
    for (const f of files) {
      const prepared = await prepareFile(f, f.name, { kind: 'FOTO_EQUIPO', imagesOnly: true });
      saved.push(await storeFile(ctx, prepared, { kind: 'FOTO_EQUIPO', deviceId: device.id, clientId: device.clientId, caption }));
    }
    await transact(ctx, async (t) => {
      const s = await t.get(doc(ctx.db, 'devices', device.id));
      if (!s.exists()) throw notFound('Equipo');
      const d = plain({ ...(s.data() as DeviceDoc), id: s.id });
      d.attachments = [...d.attachments, ...saved.map(attachmentOf)];
      saveDevice(t, ctx, d);
    });
    await audit(ctx, { action: 'SUBIR_FOTOS', entity: 'Device', entityId: device.id, summary: `${saved.length} archivo(s)` });
    return saved.map(attachmentOf);
  });

  r.get('/devices/:id/label.pdf', { perms: ['devices.view'] }, async ({ ctx, params }) => {
    const device = await getDevice(ctx, params.id!);
    const { renderDeviceLabelPdf } = await import('./pdf/ticket-docs');
    const { blob, filename } = await renderDeviceLabelPdf(ctx, device);
    return new FileResult(blob, filename);
  });
}
