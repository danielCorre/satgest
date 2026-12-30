import { collection, doc, getDoc, getDocs, query, where, writeBatch } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx } from '../core/context';
import { clientCode, nowIso, plain, ref, shardOf } from '../core/db';
import { badRequest, conflict, notFound } from '../core/errors';
import { matches, optEmail, optStr, paged, paginationSchema, parse, reqStr, sortBy } from '../core/http';
import { LiveIndex } from '../core/live';
import { FileResult, Router } from '../core/router';
import { batched, transact, type Tx, type Writer } from '../core/tx';
import { normalizeTaxId, validateSpanishTaxId } from '../core/validators';
import { exportRows } from './export';
import { deleteFile } from './files';
import { audit, diff } from './shared';
import { CLOSED_STATUSES, ticketIndex } from './tickets-core';
import { DEVICE_SHARDS, deviceIndex } from './devices';
import { quoteIndex } from './quotes-core';
import { createAuthUser, revokeNow, sendAccessEmail } from './users';

export interface ClientDoc {
  id: string;
  code: string;
  type: 'PARTICULAR' | 'EMPRESA';
  name: string;
  tradeName: string | null;
  taxId: string | null;
  email: string | null;
  phone: string | null;
  phone2: string | null;
  address: string | null;
  postalCode: string | null;
  city: string | null;
  province: string | null;
  country: string;
  contactPerson: string | null;
  notes: string | null;
  preferredChannel: 'EMAIL' | 'WHATSAPP' | 'AMBOS' | 'NINGUNO';
  privacyAcceptedAt: string | null;
  marketingConsent: boolean;
  branchId: string | null;
  active: boolean;
  anonymizedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ClientSummary = Pick<
  ClientDoc,
  'id' | 'code' | 'type' | 'name' | 'tradeName' | 'taxId' | 'email' | 'phone' | 'phone2' | 'city' | 'province' | 'postalCode' | 'address' | 'contactPerson' | 'active' | 'anonymizedAt' | 'createdAt' | 'preferredChannel' | 'branchId'
>;

export const CLIENT_SHARDS = 8;
export const clientIndex = (ctx: Ctx) => {
  if (!ctx.live.clientIndex) ctx.live.clientIndex = new LiveIndex<ClientSummary>(ctx, 'clientIndex') as never;
  return ctx.live.clientIndex as unknown as LiveIndex<ClientSummary>;
};

const summarize = (c: ClientDoc): ClientSummary => ({
  id: c.id,
  code: c.code,
  type: c.type,
  name: c.name,
  tradeName: c.tradeName,
  taxId: c.taxId,
  email: c.email,
  phone: c.phone,
  phone2: c.phone2,
  city: c.city,
  province: c.province,
  postalCode: c.postalCode,
  address: c.address,
  contactPerson: c.contactPerson,
  active: c.active,
  anonymizedAt: c.anonymizedAt,
  createdAt: c.createdAt,
  preferredChannel: c.preferredChannel,
  branchId: c.branchId,
});

/** Proyección para el portal: el propio cliente solo ve (y cambia) sus preferencias. */
const portalProjection = (c: ClientDoc) => ({
  id: c.id,
  code: c.code,
  name: c.name,
  type: c.type,
  taxId: c.taxId,
  email: c.email,
  phone: c.phone,
  address: c.address,
  postalCode: c.postalCode,
  city: c.city,
  province: c.province,
  preferredChannel: c.preferredChannel,
  marketingConsent: c.marketingConsent,
  privacyAcceptedAt: c.privacyAcceptedAt,
  updatedAt: c.updatedAt,
});

export function saveClient(w: Writer, ctx: Ctx, c: ClientDoc) {
  c.updatedAt = nowIso();
  const { id: _id, ...data } = c;
  w.set(ref(ctx, 'clients', c.id), data);
  clientIndex(ctx).put(w, shardOf(c.id, CLIENT_SHARDS), c.id, summarize(c));
  w.set(ref(ctx, 'portalClients', c.id), portalProjection(c));
}

export async function getClient(ctx: Ctx, id: string): Promise<ClientDoc> {
  const s = await getDoc(doc(ctx.db, 'clients', id));
  if (!s.exists()) throw notFound('Cliente');
  return plain({ ...(s.data() as ClientDoc), id: s.id });
}

export const clientSchema = z.object({
  type: z.enum(['PARTICULAR', 'EMPRESA']).default('PARTICULAR'),
  name: reqStr(200, 'El nombre o razón social es obligatorio'),
  tradeName: optStr(200),
  taxId: optStr(30),
  email: optEmail,
  phone: optStr(30),
  phone2: optStr(30),
  address: optStr(250),
  postalCode: optStr(10),
  city: optStr(100),
  province: optStr(100),
  country: z.string().trim().max(60).default('España'),
  contactPerson: optStr(150),
  notes: optStr(5000),
  preferredChannel: z.enum(['EMAIL', 'WHATSAPP', 'AMBOS', 'NINGUNO']).default('EMAIL'),
  privacyAccepted: z.boolean().optional(),
  marketingConsent: z.boolean().default(false),
  branchId: optStr(40),
  active: z.boolean().optional(),
});

export async function checkTaxId(ctx: Ctx, taxId: string | null | undefined, excludeId?: string) {
  if (!taxId) return null;
  const v = normalizeTaxId(taxId);
  if (validateSpanishTaxId(v) === false) throw badRequest('Datos no válidos', { taxId: 'El DNI/NIE/CIF no es válido (dígito de control incorrecto)' });
  const dup = (await clientIndex(ctx).all()).find((c) => c.taxId === v && c.id !== excludeId && !c.anonymizedAt);
  if (dup) throw conflict(`Ya existe el cliente ${dup.code} (${dup.name}) con ese NIF`);
  return v;
}

/** Numeración correlativa sin huecos (contador en una transacción). */
export async function nextCounter(t: Tx, ctx: Ctx, key: string) {
  const r = ref(ctx, 'counters', key);
  const s = await t.get(r);
  const value = s.exists() ? Number((s.data() as { value: number }).value) + 1 : 1;
  t.set(r, { value });
  return value;
}

type NewClient = Omit<z.infer<typeof clientSchema>, 'privacyAccepted'> & { privacyAccepted?: boolean };

/** Alta de cliente dentro de una transacción (usada también al procesar el formulario web). */
export async function createClientTx(t: Tx, ctx: Ctx, data: NewClient, taxId: string | null): Promise<ClientDoc> {
  const seq = await nextCounter(t, ctx, 'client');
  const { privacyAccepted, ...rest } = data;
  const now = nowIso();
  const c: ClientDoc = {
    id: doc(collection(ctx.db, 'clients')).id,
    code: clientCode(seq),
    type: rest.type,
    name: rest.name,
    tradeName: rest.tradeName ?? null,
    taxId,
    email: rest.email ?? null,
    phone: rest.phone ?? null,
    phone2: rest.phone2 ?? null,
    address: rest.address ?? null,
    postalCode: rest.postalCode ?? null,
    city: rest.city ?? null,
    province: rest.province ?? null,
    country: rest.country ?? 'España',
    contactPerson: rest.contactPerson ?? null,
    notes: rest.notes ?? null,
    preferredChannel: rest.preferredChannel,
    privacyAcceptedAt: privacyAccepted ? now : null,
    marketingConsent: rest.marketingConsent ?? false,
    branchId: rest.branchId ?? ctx.user?.branchId ?? null,
    active: rest.active ?? true,
    anonymizedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  saveClient(t, ctx, c);
  return c;
}

const listSchema = paginationSchema.extend({
  type: z.enum(['PARTICULAR', 'EMPRESA']).optional(),
  active: z.enum(['true', 'false', 'all']).default('true'),
  export: z.enum(['csv', 'xlsx']).optional(),
});

export function registerClients(r: Router) {
  r.get('/clients', { perms: ['clients.view'] }, async ({ ctx, query: qs }) => {
    const q = parse(listSchema, qs);
    const [clients, tickets, devices] = await Promise.all([clientIndex(ctx).all(), ticketIndex(ctx).all(), deviceIndex(ctx).all()]);
    let rows = clients.filter((c) => (!q.type || c.type === q.type) && (q.active === 'all' || c.active === (q.active === 'true')));
    if (q.q) {
      const term = q.q.trim();
      const digits = term.replace(/\D/g, '');
      const tax = normalizeTaxId(term);
      rows = rows.filter(
        (c) =>
          matches(term, c.name, c.tradeName, c.email, c.code, c.contactPerson) ||
          (!!c.taxId && tax.length > 0 && c.taxId.includes(tax)) ||
          (digits.length >= 3 && [c.phone, c.phone2].some((p) => p?.replace(/\D/g, '').includes(digits))),
      );
    }
    const key = ['name', 'code', 'createdAt', 'city'].includes(q.sort ?? '') ? (q.sort as 'name' | 'code' | 'createdAt' | 'city') : 'createdAt';
    rows = sortBy(rows, (c) => (key === 'name' || key === 'city' ? (c[key] ?? '').toLowerCase() : c[key]), q.dir);
    if (q.export) {
      return exportRows(q.export, 'clientes', [
        { header: 'Código', value: (c) => c.code },
        { header: 'Tipo', value: (c) => c.type },
        { header: 'Nombre / razón social', value: (c) => c.name, width: 35 },
        { header: 'NIF', value: (c) => c.taxId },
        { header: 'Teléfono', value: (c) => c.phone },
        { header: 'Email', value: (c) => c.email, width: 30 },
        { header: 'Dirección', value: (c) => c.address, width: 35 },
        { header: 'CP', value: (c) => c.postalCode },
        { header: 'Población', value: (c) => c.city },
        { header: 'Provincia', value: (c) => c.province },
        { header: 'Persona de contacto', value: (c) => c.contactPerson },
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

  r.post('/clients', { perms: ['clients.create'] }, async ({ ctx, body }) => {
    const data = parse(clientSchema, body);
    const taxId = await checkTaxId(ctx, data.taxId);
    const client = await transact(ctx, (t) => createClientTx(t, ctx, data, taxId));
    await audit(ctx, { action: 'CREAR', entity: 'Client', entityId: client.id, summary: `${client.code} ${client.name}` });
    return client;
  });

  r.get('/clients/:id', { perms: ['clients.view'] }, async ({ ctx, params }) => {
    const client = await getClient(ctx, params.id!);
    const [devSnap, userSnap, tickets, quotes, catalog] = await Promise.all([
      getDocs(query(collection(ctx.db, 'devices'), where('clientId', '==', client.id))),
      getDocs(query(collection(ctx.db, 'users'), where('clientId', '==', client.id))),
      ticketIndex(ctx).all(),
      quoteIndex(ctx).all(),
      import('./shared').then((m) => m.getCatalog(ctx)),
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
    const { privacyAccepted, ...data } = parse(clientSchema.partial(), body);
    const taxId = data.taxId !== undefined ? await checkTaxId(ctx, data.taxId, params.id) : undefined;
    const { before, client } = await transact(ctx, async (t) => {
      const s = await t.get(doc(ctx.db, 'clients', params.id!));
      if (!s.exists()) throw notFound('Cliente');
      const before = plain({ ...(s.data() as ClientDoc), id: s.id });
      if (before.anonymizedAt) throw conflict('El cliente fue anonimizado y no puede modificarse');
      const client: ClientDoc = { ...before };
      for (const [k, v] of Object.entries(data)) if (v !== undefined) (client as unknown as Record<string, unknown>)[k] = v;
      if (taxId !== undefined) client.taxId = taxId;
      if (privacyAccepted !== undefined) client.privacyAcceptedAt = privacyAccepted ? (before.privacyAcceptedAt ?? nowIso()) : null;
      saveClient(t, ctx, client);
      return { before, client };
    });
    await audit(ctx, { action: 'MODIFICAR', entity: 'Client', entityId: client.id, summary: client.code, changes: diff(before as never, { ...data, taxId } as never) });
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
    const [devs, users] = await Promise.all([
      getDocs(query(collection(ctx.db, 'devices'), where('clientId', '==', client.id))),
      getDocs(query(collection(ctx.db, 'users'), where('clientId', '==', client.id))),
    ]);
    await batched(ctx, (w) => {
      for (const d of devs.docs) {
        w.delete(d.ref);
        w.delete(ref(ctx, 'portalDevices', d.id));
        deviceIndex(ctx).put(w, shardOf(d.id, DEVICE_SHARDS), d.id, null);
      }
      for (const u of users.docs) w.update(u.ref, { active: false, clientId: null, revokedAt: revokeNow() });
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
      tradeName: null,
      taxId: null,
      email: null,
      phone: null,
      phone2: null,
      address: null,
      postalCode: null,
      city: null,
      province: null,
      contactPerson: null,
      notes: null,
      marketingConsent: false,
      preferredChannel: 'NINGUNO',
      active: false,
      anonymizedAt: nowIso(),
    };
    const users = await getDocs(query(collection(ctx.db, 'users'), where('clientId', '==', client.id)));
    const outbox = await getDocs(query(collection(ctx.db, 'outbox'), where('clientId', '==', client.id)));
    await batched(ctx, (w) => {
      saveClient(w, ctx, anon);
      // La cuenta de acceso (correo) se elimina en la consola de Firebase → Authentication (docs/SEGURIDAD_RGPD.md).
      for (const u of users.docs) w.update(u.ref, { active: false, clientId: null, name: 'Usuario eliminado', email: `eliminado-${u.id}`, phone: null, revokedAt: revokeNow() });
      for (const m of outbox.docs) w.update(m.ref, { recipient: '[anonimizado]', body: '[anonimizado]', subject: null, client: { id: client.id, name: anon.name } });
    });
    // Tickets: sin datos personales, sin códigos de acceso ni mensajes del cliente.
    for (const t of own) {
      await transact(ctx, async (tx) => {
        const s = await tx.get(doc(ctx.db, 'tickets', t.id));
        if (!s.exists()) return;
        const { docToTicket, saveTicket } = await import('./tickets-core');
        const tk = docToTicket(s);
        tk.client = { ...tk.client, name: anon.name, phone: null, phone2: null, email: null, taxId: null, anonymizedAt: anon.anonymizedAt, contactPerson: null };
        tk.deliveredToName = null;
        tk.deliveredToDocument = null;
        tk.attachments = tk.attachments.filter((a) => !personal.includes(a.id));
        if (tk.hasAccessCode) {
          tk.hasAccessCode = false;
          tk.accessCodeRemovedAt = nowIso();
          tx.delete(ref(ctx, 'secrets', tk.id));
        }
        saveTicket(tx, ctx, tk);
      });
      const tk = await getDoc(doc(ctx.db, 'tickets', t.id));
      const trackingId = tk.data()?.trackingId as string | undefined;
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

  r.post('/clients/:id/portal-users', { perms: ['clients.portal'] }, async ({ ctx, params, body }) => {
    const data = parse(z.object({ email: z.string().trim().toLowerCase().email('Correo no válido'), name: reqStr(120) }), body);
    const client = await getClient(ctx, params.id!);
    if (client.anonymizedAt) throw notFound('Cliente');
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
    return { user: { id: uid, email: data.email, name: data.name }, activationLink: null, emailSent: true };
  });

  r.post('/clients/:id/portal-users/:userId/resend', { perms: ['clients.portal'] }, async ({ ctx, params }) => {
    const s = await getDoc(doc(ctx.db, 'users', params.userId!));
    if (!s.exists() || s.data().clientId !== params.id || s.data().role !== 'CLIENTE') throw notFound('Usuario');
    await sendAccessEmail(ctx, s.data().email as string);
    await audit(ctx, { action: 'REENVIAR_ACCESO_PORTAL', entity: 'Client', entityId: params.id, summary: s.data().email as string });
    return { ok: true, activationLink: null, emailSent: true };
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
      tk.client = { ...tk.client, name: c.name, code: c.code, phone: c.phone, phone2: c.phone2, email: c.email, taxId: c.taxId, preferredChannel: c.preferredChannel, type: c.type, contactPerson: c.contactPerson };
      saveTicket(tx, ctx, tk, { touch: false });
    });
  }
}

export const clientCopy = (c: ClientDoc) => ({
  id: c.id,
  code: c.code,
  name: c.name,
  phone: c.phone,
  phone2: c.phone2,
  email: c.email,
  taxId: c.taxId,
  preferredChannel: c.preferredChannel,
  anonymizedAt: c.anonymizedAt,
  type: c.type,
  contactPerson: c.contactPerson,
});

