import { collection, doc, getDoc, getDocs, query, where, writeBatch } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx } from '../core/context';
import { clientCode, nowIso, plain, ref, shardOf } from '../core/db';
import { conflict, notFound } from '../core/errors';
import { matches, optEmail, optStr, paged, paginationSchema, parse, reqStr, sortBy } from '../core/http';
import { LiveIndex } from '../core/live';
import { FileResult, Router } from '../core/router';
import { batched, transact, type Tx, type Writer } from '../core/tx';
import { exportRows } from './export';
import { deleteFile } from './files';
import { audit, diff } from './shared';
import { createAuthUser, revokeNow, sendAccessEmail } from './users';
import { CLOSED_STATUSES, ticketIndex } from './tickets-core';
import { DEVICE_SHARDS, deviceIndex, saveDevice, type DeviceDoc } from './devices';
import { quoteIndex, saveQuote, type QuoteDoc } from './quotes-core';

/**
 * Persona de la Fundación que solicita la reparación. Solo se guardan los datos imprescindibles
 * (minimización, RGPD): nombre, correo para los avisos y centro o departamento.
 */
export interface ClientDoc {
  id: string;
  code: string;
  name: string;
  email: string | null;
  center: string | null;
  notes: string | null;
  branchId: string | null;
  active: boolean;
  anonymizedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ClientSummary = Pick<ClientDoc, 'id' | 'code' | 'name' | 'email' | 'center' | 'active' | 'anonymizedAt' | 'createdAt' | 'branchId'>;

export const CLIENT_SHARDS = 8;
export const clientIndex = (ctx: Ctx) => {
  if (!ctx.live.clientIndex) ctx.live.clientIndex = new LiveIndex<ClientSummary>(ctx, 'clientIndex') as never;
  return ctx.live.clientIndex as unknown as LiveIndex<ClientSummary>;
};

const summarize = (c: ClientDoc): ClientSummary => ({
  id: c.id,
  code: c.code,
  name: c.name,
  email: c.email,
  center: c.center,
  active: c.active,
  anonymizedAt: c.anonymizedAt,
  createdAt: c.createdAt,
  branchId: c.branchId,
});

export function saveClient(w: Writer, ctx: Ctx, c: ClientDoc) {
  c.updatedAt = nowIso();
  // Solo los campos actuales: los de versiones anteriores (DNI, teléfonos, dirección…) se descartan al guardar.
  const data = {
    code: c.code,
    name: c.name,
    email: c.email ?? null,
    center: c.center ?? null,
    notes: c.notes ?? null,
    branchId: c.branchId ?? null,
    active: c.active,
    anonymizedAt: c.anonymizedAt ?? null,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
  w.set(ref(ctx, 'clients', c.id), data);
  clientIndex(ctx).put(w, shardOf(c.id, CLIENT_SHARDS), c.id, summarize(c));
  writeClientPortal(w, ctx, c);
}

/** Lo que ve el propio cliente de su ficha en el portal (sin observaciones internas). */
export function writeClientPortal(w: Writer, ctx: Ctx, c: ClientDoc) {
  w.set(ref(ctx, 'portalClients', c.id), { id: c.id, code: c.code, name: c.name, email: c.email ?? null, center: c.center ?? null, updatedAt: c.updatedAt });
}

export async function getClient(ctx: Ctx, id: string): Promise<ClientDoc> {
  const s = await getDoc(doc(ctx.db, 'clients', id));
  if (!s.exists()) throw notFound('Cliente');
  return plain({ ...(s.data() as ClientDoc), id: s.id });
}

export const clientSchema = z.object({
  name: reqStr(200, 'El nombre es obligatorio'),
  email: optEmail,
  center: optStr(150),
  notes: optStr(5000),
  branchId: optStr(40),
  active: z.boolean().optional(),
});

/** Numeración correlativa sin huecos (contador en una transacción). */
export async function nextCounter(t: Tx, ctx: Ctx, key: string) {
  const r = ref(ctx, 'counters', key);
  const s = await t.get(r);
  const value = s.exists() ? Number((s.data() as { value: number }).value) + 1 : 1;
  t.set(r, { value });
  return value;
}

type NewClient = z.infer<typeof clientSchema>;

/** Alta de cliente dentro de una transacción (numeración correlativa). */
export async function createClientTx(t: Tx, ctx: Ctx, data: NewClient): Promise<ClientDoc> {
  const seq = await nextCounter(t, ctx, 'client');
  const now = nowIso();
  const c: ClientDoc = {
    id: doc(collection(ctx.db, 'clients')).id,
    code: clientCode(seq),
    name: data.name,
    email: data.email ?? null,
    center: data.center ?? null,
    notes: data.notes ?? null,
    branchId: data.branchId ?? ctx.user?.branchId ?? null,
    active: data.active ?? true,
    anonymizedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  saveClient(t, ctx, c);
  return c;
}

const listSchema = paginationSchema.extend({
  center: z.string().optional(),
  active: z.enum(['true', 'false', 'all']).default('true'),
  export: z.enum(['csv', 'xlsx']).optional(),
});

export function registerClients(r: Router) {
  r.get('/clients', { perms: ['clients.view'] }, async ({ ctx, query: qs }) => {
    const q = parse(listSchema, qs);
    const [clients, tickets, devices] = await Promise.all([clientIndex(ctx).all(), ticketIndex(ctx).all(), deviceIndex(ctx).all()]);
    let rows = clients.filter((c) => (!q.center || c.center === q.center) && (q.active === 'all' || c.active === (q.active === 'true')));
    if (q.q) rows = rows.filter((c) => matches(q.q!.trim(), c.name, c.email, c.code, c.center));
    const key = ['name', 'code', 'createdAt', 'center'].includes(q.sort ?? '') ? (q.sort as 'name' | 'code' | 'createdAt' | 'center') : 'createdAt';
    rows = sortBy(rows, (c) => (key === 'name' || key === 'center' ? (c[key] ?? '').toLowerCase() : c[key]), q.dir);
    if (q.export) {
      return exportRows(q.export, 'clientes', [
        { header: 'Código', value: (c) => c.code },
        { header: 'Nombre y apellidos', value: (c) => c.name, width: 35 },
        { header: 'Correo electrónico', value: (c) => c.email, width: 30 },
        { header: 'Centro o departamento', value: (c) => c.center, width: 30 },
        { header: 'Fecha de alta', value: (c) => new Date(c.createdAt) },
      ], rows);
    }
    const page = paged(rows, q);
    const counts = (id: string) => ({
      devices: devices.filter((d) => d.clientId === id).length,
      tickets: tickets.filter((t) => t.clientId === id).length,
    });
    return {
      ...page,
      items: page.items.map((c) => ({
        ...c,
        _count: counts(c.id),
        openTickets: tickets.filter((t) => t.clientId === c.id && !CLOSED_STATUSES.includes(t.status)).length,
      })),
    };
  });

  /** Centros o departamentos ya usados (para proponerlos al dar de alta). */
  r.get('/clients/centers', { perms: ['clients.view'] }, async ({ ctx }) =>
    [...new Set((await clientIndex(ctx).all()).map((c) => c.center?.trim()).filter((c): c is string => !!c))].sort((a, b) => a.localeCompare(b, 'es')),
  );

  r.post('/clients', { perms: ['clients.create'] }, async ({ ctx, body }) => {
    const data = parse(clientSchema, body);
    const client = await transact(ctx, (t) => createClientTx(t, ctx, data));
    await audit(ctx, { action: 'CREAR', entity: 'Client', entityId: client.id, summary: `${client.code} ${client.name}` });
    return client;
  });

  r.get('/clients/:id', { perms: ['clients.view'] }, async ({ ctx, params }) => {
    const client = await getClient(ctx, params.id!);
    const [devSnap, tickets, quotes, catalog, userSnap] = await Promise.all([
      getDocs(query(collection(ctx.db, 'devices'), where('clientId', '==', client.id))),
      ticketIndex(ctx).all(),
      quoteIndex(ctx).all(),
      import('./shared').then((m) => m.getCatalog(ctx)),
      getDocs(query(collection(ctx.db, 'users'), where('clientId', '==', client.id))),
    ]);
    const own = tickets.filter((t) => t.clientId === client.id);
    const devices = sortBy(
      devSnap.docs.map((d) => plain({ ...(d.data() as Record<string, unknown>), id: d.id }) as Record<string, unknown> & { id: string; createdAt: string }),
      (d) => d.createdAt,
      'desc',
    ).map((d) => ({ ...d, _count: { tickets: own.filter((t) => t.deviceId === d.id).length } }));
    const branch = catalog.branches.find((b) => b.id === client.branchId);
    return {
      ...client,
      branch: branch ? { id: branch.id, name: branch.name } : null,
      devices,
      users: userSnap.docs
        .map((u) => plain({ ...(u.data() as Record<string, unknown>), id: u.id }) as Record<string, unknown>)
        .filter((u) => u.role === 'CLIENTE')
        .map((u) => ({ id: u.id, email: u.email, name: u.name, active: u.active, lastLoginAt: u.lastLoginAt ?? null, createdAt: u.createdAt, activated: !!u.lastLoginAt })),
      stats: {
        openTickets: own.filter((t) => !CLOSED_STATUSES.includes(t.status)).length,
        closedTickets: own.filter((t) => CLOSED_STATUSES.includes(t.status)).length,
        quotesPending: quotes.filter((q) => q.clientId === client.id && ['ENVIADO', 'PENDIENTE_APROBACION'].includes(q.status)).length,
      },
    };
  });

  r.patch('/clients/:id', { perms: ['clients.update'] }, async ({ ctx, params, body }) => {
    const data = parse(clientSchema.partial(), body);
    const { before, client } = await transact(ctx, async (t) => {
      const s = await t.get(doc(ctx.db, 'clients', params.id!));
      if (!s.exists()) throw notFound('Cliente');
      const before = plain({ ...(s.data() as ClientDoc), id: s.id });
      if (before.anonymizedAt) throw conflict('El cliente fue anonimizado y no puede modificarse');
      const client: ClientDoc = { ...before };
      for (const [k, v] of Object.entries(data)) if (v !== undefined) (client as unknown as Record<string, unknown>)[k] = v;
      saveClient(t, ctx, client);
      return { before, client };
    });
    await audit(ctx, { action: 'MODIFICAR', entity: 'Client', entityId: client.id, summary: client.code, changes: diff(before as never, data as never) });
    // Los datos del cliente copiados en sus tickets se actualizan para listados y documentos.
    await refreshClientCopies(ctx, client);
    return client;
  });

  r.delete('/clients/:id', { perms: ['clients.delete'] }, async ({ ctx, params }) => {
    const client = await getClient(ctx, params.id!);
    const tickets = (await ticketIndex(ctx).all()).filter((t) => t.clientId === client.id).length;
    const quotes = (await quoteIndex(ctx).all()).filter((q) => q.clientId === client.id).length;
    if (tickets || quotes) {
      throw conflict(`El cliente tiene historial (${tickets} tickets, ${quotes} presupuestos) y no puede eliminarse. Puede desactivarlo o anonimizarlo (RGPD).`);
    }
    const devs = await getDocs(query(collection(ctx.db, 'devices'), where('clientId', '==', client.id)));
    await batched(ctx, (w) => {
      for (const d of devs.docs) {
        w.delete(d.ref);
        w.delete(ref(ctx, 'portalDevices', d.id));
        deviceIndex(ctx).put(w, shardOf(d.id, DEVICE_SHARDS), d.id, null);
      }
      w.delete(ref(ctx, 'clients', client.id));
      w.delete(ref(ctx, 'portalClients', client.id));
      clientIndex(ctx).put(w, shardOf(client.id, CLIENT_SHARDS), client.id, null);
    });
    await audit(ctx, { action: 'ELIMINAR', entity: 'Client', entityId: client.id, summary: `${client.code} ${client.name}` });
  });

  /** Derecho de supresión (RGPD): elimina los datos personales y conserva el historial técnico sin datos identificativos. */
  r.post('/clients/:id/anonymize', { perms: ['clients.delete'] }, async ({ ctx, params, body }) => {
    parse(z.object({ confirm: z.literal(true, { message: 'Debe confirmar la anonimización' }) }), body);
    const client = await getClient(ctx, params.id!);
    const own = (await ticketIndex(ctx).all()).filter((t) => t.clientId === client.id);
    if (own.some((t) => !CLOSED_STATUSES.includes(t.status))) throw conflict('El cliente tiene reparaciones en curso. Ciérrelas antes de anonimizar.');

    // Firmas manuscritas y documentos adjuntos identifican a la persona: se eliminan.
    const files = await getDocs(query(collection(ctx.db, 'files'), where('clientId', '==', client.id)));
    const personal = files.docs.filter((f) => ['FIRMA_RECEPCION', 'FIRMA_ENTREGA', 'DOCUMENTO'].includes(f.data().kind as string)).map((f) => f.id);
    for (const id of personal) await deleteFile(ctx, id);

    const anon: ClientDoc = {
      ...client,
      name: `Cliente anonimizado ${client.code}`,
      email: null,
      center: null,
      notes: null,
      active: false,
      anonymizedAt: nowIso(),
    };
    const byClient = (name: string) => getDocs(query(collection(ctx.db, name), where('clientId', '==', client.id)));
    const [outbox, devices, quotes, users] = await Promise.all([byClient('outbox'), byClient('devices'), byClient('quotes'), byClient('users')]);
    const ref3 = { id: client.id, name: anon.name, code: client.code };
    await batched(ctx, (w) => {
      saveClient(w, ctx, anon);
      // Usuarios del portal: desactivados y sin datos personales. La cuenta (correo) se borra en la
      // consola de Firebase → Authentication (docs/SEGURIDAD_RGPD.md).
      for (const u of users.docs) w.update(u.ref, { active: false, clientId: null, name: 'Usuario eliminado', email: `eliminado-${u.id}`, phone: null, revokedAt: revokeNow() });
      for (const m of outbox.docs) w.update(m.ref, { recipient: '[anonimizado]', body: '[anonimizado]', subject: null, client: { id: client.id, name: anon.name } });
      // El nombre también va copiado en sus equipos y presupuestos (y en sus índices).
      for (const d of devices.docs) saveDevice(w, ctx, { ...(plain(d.data()) as DeviceDoc), id: d.id, client: ref3 });
      for (const q of quotes.docs) saveQuote(w, ctx, { ...(plain(q.data()) as QuoteDoc), id: q.id, client: ref3 });
    });
    // Tickets: sin datos personales ni códigos de acceso.
    for (const t of own) {
      await transact(ctx, async (tx) => {
        const s = await tx.get(doc(ctx.db, 'tickets', t.id));
        if (!s.exists()) return;
        const { docToTicket, saveTicket } = await import('./tickets-core');
        const tk = docToTicket(s);
        tk.client = clientCopy(anon);
        tk.deliveredToName = null;
        delete (tk as unknown as Record<string, unknown>).deliveredToDocument; // dato de versiones anteriores
        tk.attachments = tk.attachments.filter((a) => !personal.includes(a.id));
        if (tk.hasAccessCode) {
          tk.hasAccessCode = false;
          tk.accessCodeRemovedAt = nowIso();
          tx.delete(ref(ctx, 'secrets', tk.id));
        }
        saveTicket(tx, ctx, tk);
      });
      // Mensajes que escribió el cliente en el portal.
      const trackingId = (await getDoc(doc(ctx.db, 'tickets', t.id))).data()?.trackingId as string | undefined;
      if (trackingId) {
        const msgs = await getDocs(query(collection(ctx.db, 'tracking', trackingId, 'messages'), where('fromClient', '==', true)));
        if (!msgs.empty) {
          const b = writeBatch(ctx.db);
          msgs.forEach((m) => b.delete(m.ref));
          await b.commit();
        }
      }
    }
    await audit(ctx, { action: 'ANONIMIZAR', entity: 'Client', entityId: client.id, summary: client.code, changes: { archivosEliminados: personal.length } });
  });

  /** Derecho de acceso / portabilidad (RGPD): exporta todos los datos del cliente en JSON. */
  r.get('/clients/:id/data-export', { perms: ['clients.delete'] }, async ({ ctx, params }) => {
    const client = await getClient(ctx, params.id!);
    const byClient = (name: string) => getDocs(query(collection(ctx.db, name), where('clientId', '==', client.id)));
    const [devices, tickets, quotes, outbox] = await Promise.all([byClient('devices'), byClient('tickets'), byClient('quotes'), byClient('outbox')]);
    const data = {
      ...client,
      devices: devices.docs.map((d) => plain({ id: d.id, ...d.data() })),
      tickets: await Promise.all(
        tickets.docs.map(async (d) => {
          const t = plain(d.data()) as Record<string, unknown>;
          const acts = await getDocs(query(collection(ctx.db, 'tickets', d.id, 'activities'), where('isPublic', '==', true)));
          const msgs = t.trackingId ? await getDocs(collection(ctx.db, 'tracking', String(t.trackingId), 'messages')) : null;
          return {
            id: d.id,
            ...t,
            accessCode: t.hasAccessCode ? '[protegido]' : null,
            activities: acts.docs.map((a) => plain({ id: a.id, ...a.data() })),
            messages: msgs?.docs.map((m) => plain({ id: m.id, ...m.data() })) ?? [],
          };
        }),
      ),
      quotes: quotes.docs.map((d) => plain({ id: d.id, ...d.data() })),
      outboundMessages: outbox.docs.map((d) => plain({ id: d.id, ...d.data() })),
    };
    await audit(ctx, { action: 'EXPORTAR_DATOS', entity: 'Client', entityId: client.id, summary: 'Exportación RGPD' });
    return new FileResult(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `datos-${client.code}.json`);
  });

  // ── Acceso al portal de clientes ──

  /** Crea la cuenta del portal: Firebase envía al cliente un correo para elegir su contraseña. */
  r.post('/clients/:id/portal-users', { perms: ['clients.portal'] }, async ({ ctx, params, body }) => {
    const data = parse(z.object({ email: z.string().trim().toLowerCase().email('Correo no válido'), name: reqStr(120) }), body);
    const client = await getClient(ctx, params.id!);
    if (client.anonymizedAt || !client.active) throw conflict('El cliente está desactivado o anonimizado');
    const uid = await createAuthUser(ctx, data.email);
    const now = nowIso();
    await batched(ctx, (w) =>
      w.set(ref(ctx, 'users', uid), {
        email: data.email,
        name: data.name,
        phone: null,
        role: 'CLIENTE',
        active: true,
        clientId: client.id,
        branchId: null,
        departmentId: null,
        color: null,
        lastLoginAt: null,
        privacyAcceptedAt: null,
        revokedAt: null,
        createdAt: now,
        updatedAt: now,
      }),
    );
    await sendAccessEmail(ctx, data.email);
    await audit(ctx, { action: 'CREAR_ACCESO_PORTAL', entity: 'Client', entityId: client.id, summary: data.email });
    return { user: { id: uid, email: data.email, name: data.name }, emailSent: true };
  });

  r.post('/clients/:id/portal-users/:userId/resend', { perms: ['clients.portal'] }, async ({ ctx, params }) => {
    const s = await getDoc(doc(ctx.db, 'users', params.userId!));
    if (!s.exists() || s.data().clientId !== params.id || s.data().role !== 'CLIENTE') throw notFound('Usuario');
    await sendAccessEmail(ctx, s.data().email as string);
    await audit(ctx, { action: 'REENVIAR_ACCESO_PORTAL', entity: 'Client', entityId: params.id, summary: s.data().email as string });
    return { ok: true, emailSent: true };
  });

  r.patch('/clients/:id/portal-users/:userId', { perms: ['clients.portal'] }, async ({ ctx, params, body }) => {
    const { active } = parse(z.object({ active: z.boolean() }), body);
    const s = await getDoc(doc(ctx.db, 'users', params.userId!));
    if (!s.exists() || s.data().clientId !== params.id || s.data().role !== 'CLIENTE') throw notFound('Usuario');
    await batched(ctx, (w) => w.update(s.ref, { active, updatedAt: nowIso(), ...(active ? {} : { revokedAt: revokeNow() }) }));
    await audit(ctx, { action: active ? 'ACTIVAR_ACCESO_PORTAL' : 'DESACTIVAR_ACCESO_PORTAL', entity: 'Client', entityId: params.id, summary: s.data().email as string });
  });
}

/** Copia los datos de contacto actualizados en los tickets abiertos del cliente. */
async function refreshClientCopies(ctx: Ctx, c: ClientDoc) {
  const open = (await ticketIndex(ctx).all()).filter((t) => t.clientId === c.id && !CLOSED_STATUSES.includes(t.status));
  const { docToTicket, saveTicket } = await import('./tickets-core');
  for (const t of open) {
    await transact(ctx, async (tx) => {
      const s = await tx.get(doc(ctx.db, 'tickets', t.id));
      if (!s.exists()) return;
      const tk = docToTicket(s);
      tk.client = clientCopy(c);
      saveTicket(tx, ctx, tk, { touch: false });
    });
  }
}

export const clientCopy = (c: ClientDoc) => ({
  id: c.id,
  code: c.code,
  name: c.name,
  email: c.email,
  center: c.center,
  anonymizedAt: c.anonymizedAt,
});
