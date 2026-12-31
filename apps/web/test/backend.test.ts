/**
 * Pruebas del backend (src/backend) contra los emuladores de Firebase con las reglas reales
 * (firestore.rules). Se ejecutan con `npm test` en la raíz, que arranca los emuladores.
 *
 * Cada «sesión» es una instancia independiente del backend, como si fueran navegadores
 * distintos: administración, recepción, dos técnicos, clientes del portal y visitantes.
 */
import { doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import { getFirestore as getAdminFirestore, Timestamp as AdminTimestamp } from 'firebase-admin/firestore';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBackend, FileResult, type Backend } from '../src/backend';

const PROJECT = 'demo-satgest';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8085';
const [fsHost, fsPort] = FS_HOST.split(':');
const PASSWORD = 'Prueba12345';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let seq = 0;
const sessions: Backend[] = [];
function session(): Backend {
  const b = createBackend({
    firebase: { apiKey: 'demo-key', authDomain: 'localhost', projectId: PROJECT, appId: 'demo' },
    appUrl: 'http://localhost:5173',
    emulator: { auth: AUTH_HOST, firestoreHost: fsHost!, firestorePort: Number(fsPort) },
    name: `s${++seq}-${Date.now()}`,
  });
  sessions.push(b);
  return b;
}

type Any = any; // respuestas JSON de las rutas
const get = (b: Backend, path: string) => b.request('GET', path) as Promise<Any>;
const post = (b: Backend, path: string, body: unknown = {}) => b.request('POST', path, body) as Promise<Any>;
const put = (b: Backend, path: string, body: unknown = {}) => b.request('PUT', path, body) as Promise<Any>;
const patch = (b: Backend, path: string, body: unknown = {}) => b.request('PATCH', path, body) as Promise<Any>;
const del = (b: Backend, path: string) => b.request('DELETE', path) as Promise<Any>;
const fails = async (p: Promise<unknown>, status: number) => {
  await expect(p).rejects.toMatchObject({ status });
};

/** Espera a que la condición se cumpla (lo que procesa otra sesión llega con retraso). */
async function until<T>(fn: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Tiempo de espera agotado${last ? `: ${String(last)}` : ''}`);
}

async function clearEmulators() {
  const h = { Authorization: 'Bearer owner' };
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE', headers: h });
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE', headers: h });
}

async function login(email: string, password = PASSWORD) {
  const b = session();
  await post(b, '/auth/login', { email, password });
  return b;
}

const unique = () => Math.random().toString(36).slice(2, 8);

let admin: Backend;
let recepcion: Backend;
let tech1: Backend;
let tech2: Backend;
let visitor: Backend;
let tech1Id: string;
let categoryId: string;

beforeAll(async () => {
  await clearEmulators();
  admin = session();
  const status = await get(admin, '/setup/status');
  expect(status.needsSetup).toBe(true);
  const r = await post(admin, '/setup', { companyName: 'Taller de pruebas', name: 'Administración', email: 'admin@example.com', password: PASSWORD });
  expect(r.user.role).toBe('ADMIN');

  for (const [email, role, name] of [
    ['recepcion@example.com', 'RECEPCION', 'Recepción'],
    ['tecnico1@example.com', 'TECNICO', 'Técnica Uno'],
    ['tecnico2@example.com', 'TECNICO', 'Técnico Dos'],
  ] as const) {
    await post(admin, '/users', { email, name, role, password: PASSWORD });
  }
  recepcion = await login('recepcion@example.com');
  tech1 = await login('tecnico1@example.com');
  tech2 = await login('tecnico2@example.com');
  tech1Id = (await get(tech1, '/auth/me')).user.id;
  visitor = session();
  categoryId = (await get(admin, '/settings/device-categories'))[0].id;
});

afterAll(async () => {
  for (const s of sessions) await s.dispose().catch(() => undefined);
});

async function repair(extra: Record<string, unknown> = {}, by: Backend = recepcion) {
  const client = await post(by, '/clients', { name: `Cliente ${unique()}`, email: `c.${unique()}@example.com`, center: 'Centro de pruebas' });
  const device = await post(by, '/devices', { clientId: client.id, categoryId, brand: 'Lenovo', model: 'T14', serialNumber: `SN${unique()}` });
  const ticket = await post(by, '/tickets', { clientId: client.id, deviceId: device.id, problemDescription: 'No enciende', ...extra });
  return { client, device, ticket };
}

describe('instalación y sesiones', () => {
  it('solo permite instalar una vez', async () => {
    await fails(post(session(), '/setup', { companyName: 'Otro', name: 'Intruso', email: 'otro@example.com', password: PASSWORD }), 409);
    expect((await get(session(), '/setup/status')).needsSetup).toBe(false);
  });

  it('rechaza credenciales incorrectas y cuentas sin perfil', async () => {
    await fails(post(session(), '/auth/login', { email: 'admin@example.com', password: 'mala-clave-123' }), 401);
  });

  it('el personal no administrador no puede gestionar usuarios ni configuración', async () => {
    await fails(get(recepcion, '/users'), 403);
    await fails(patch(recepcion, '/settings/company', { name: 'Hackeado' }), 403);
    // Ni aunque se salte la interfaz y escriba directamente en Firestore.
    await expect(setDoc(doc(recepcion.ctx.db, 'config', 'company'), { name: 'Hackeado' })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(updateDoc(doc(tech1.ctx.db, 'users', tech1Id), { role: 'ADMIN' })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('cerrar las sesiones de un usuario lo expulsa', async () => {
    const extra = await post(admin, '/users', { email: `t.${unique()}@example.com`, name: 'Temporal', role: 'TECNICO', password: PASSWORD });
    const s = await login(extra.email);
    expect((await get(s, '/auth/me')).user.id).toBe(extra.id);
    await del(admin, `/users/${extra.id}/sessions`);
    await until(async () => !s.ctx.user);
    await fails(get(s, '/tickets'), 401);
  });
});

describe('tickets, técnicos y códigos de acceso', () => {
  it('numera correlativamente y guarda el código de acceso aparte', async () => {
    const a = (await repair({ accessCode: '4821', accessCodeType: 'PIN' })).ticket;
    const b = (await repair()).ticket;
    const year = new Date().getFullYear();
    expect(a.number).toMatch(new RegExp(`^SAT-${year}-\\d{5}$`));
    expect(Number(b.number.slice(-5))).toBe(Number(a.number.slice(-5)) + 1);
    const t = await get(recepcion, `/tickets/${a.id}`);
    expect(t.status).toBe('PENDIENTE_DIAGNOSTICO');
    expect(JSON.stringify(t)).not.toContain('4821');
    // Numeración: nadie puede saltarse números.
    await expect(setDoc(doc(recepcion.ctx.db, 'counters', `ticket-${year}`), { value: 999 })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('el código solo lo lee el técnico asignado', async () => {
    const { ticket } = await repair({ accessCode: '9911', accessCodeType: 'PIN' });
    await expect(getDoc(doc(tech1.ctx.db, 'secrets', ticket.id))).rejects.toMatchObject({ code: 'permission-denied' });
    await post(tech1, `/tickets/${ticket.id}/accept`);
    expect((await get(tech1, `/tickets/${ticket.id}/access-code`)).code).toBe('9911');
    await expect(getDoc(doc(tech2.ctx.db, 'secrets', ticket.id))).rejects.toMatchObject({ code: 'permission-denied' });
    // El otro técnico ya no ve el ticket completo ni puede tocarlo.
    await fails(get(tech2, `/tickets/${ticket.id}`), 403);
    await expect(getDoc(doc(tech2.ctx.db, 'tickets', ticket.id))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('recorre el flujo completo con control de calidad, entrega firmada y garantía', async () => {
    const { ticket } = await repair();
    await post(tech1, `/tickets/${ticket.id}/accept`);
    await fails(post(tech2, `/tickets/${ticket.id}/status`, { status: 'EN_REPARACION' }), 403);
    for (const status of ['EN_REPARACION', 'EN_PRUEBAS', 'REPARADO']) await post(tech1, `/tickets/${ticket.id}/status`, { status });
    await fails(post(tech1, `/tickets/${ticket.id}/status`, { status: 'PENDIENTE_RECOGIDA' }), 403);
    // Tampoco escribiendo directamente en Firestore.
    await expect(updateDoc(doc(tech1.ctx.db, 'tickets', ticket.id), { status: 'PENDIENTE_RECOGIDA' })).rejects.toMatchObject({ code: 'permission-denied' });
    await post(admin, `/tickets/${ticket.id}/qc`, { approved: true, notes: 'Verificado' });
    const d = await post(recepcion, `/tickets/${ticket.id}/deliver`, { deliveredToName: 'Titular', signature: PNG });
    expect(d.ticket.status).toBe('ENTREGADO');
    const t = await get(recepcion, `/tickets/${ticket.id}`);
    expect(t.warranty?.status).toBe('ACTIVA');
    expect(t.statusHistory.map((h: Any) => h.toStatus)).toEqual(expect.arrayContaining(['EN_DIAGNOSTICO', 'EN_REPARACION', 'EN_PRUEBAS', 'REPARADO', 'PENDIENTE_RECOGIDA', 'ENTREGADO']));
  });

  it('el administrador también trabaja como técnico', async () => {
    const adminId = (await get(admin, '/auth/me')).user.id;
    expect((await get(recepcion, '/users/technicians')).map((u: Any) => u.id)).toContain(adminId);
    // Se le asigna al dar de alta la reparación (asignar es cosa de administración y responsables)…
    const a = (await repair({ assignedTechId: adminId }, admin)).ticket;
    expect((await get(recepcion, `/tickets/${a.id}`)).assignedTech?.id).toBe(adminId);
    // …o después.
    const b = (await repair()).ticket;
    await post(admin, `/tickets/${b.id}/assign`, { techId: adminId });
    expect((await get(recepcion, `/tickets/${b.id}`)).assignedTech?.id).toBe(adminId);
    // Al empezar el diagnóstico de una reparación sin técnico, se la queda.
    const c = (await repair()).ticket;
    const started = await post(admin, `/tickets/${c.id}/status`, { status: 'EN_DIAGNOSTICO' });
    expect(started.assignedTech?.id ?? (await get(admin, `/tickets/${c.id}`)).assignedTech?.id).toBe(adminId);
    const mine = await get(admin, '/tickets?techId=me&open=true&pageSize=100');
    expect(mine.items.map((t: Any) => t.id)).toEqual(expect.arrayContaining([a.id, b.id, c.id]));
  });

  it('genera los documentos PDF', async () => {
    const { ticket, device } = await repair({ accessCode: '1', accessCodeType: 'PIN' });
    for (const path of [`/tickets/${ticket.id}/receipt.pdf`, `/tickets/${ticket.id}/label.pdf`, `/tickets/${ticket.id}/report.pdf`, `/devices/${device.id}/label.pdf`]) {
      const r = await recepcion.request('GET', path);
      expect(r).toBeInstanceOf(FileResult);
      const head = new TextDecoder().decode(new Uint8Array(await (r as FileResult).blob.slice(0, 5).arrayBuffer()));
      expect(head).toBe('%PDF-');
    }
  });
});

describe('acceso sin sesión y cuentas', () => {
  it('sin sesión no se accede a nada salvo el nombre de la entidad', async () => {
    const { client, ticket } = await repair({ internalNotes: 'NOTA-INTERNA-SECRETA' });
    const pub = await get(visitor, '/public/company');
    expect(pub.installed).toBe(true);
    expect(JSON.stringify(pub)).not.toContain('NOTA-INTERNA-SECRETA');
    expect(pub.categories).toBeUndefined();
    expect(typeof pub.privacyNotice).toBe('string');
    // No hay consulta pública ni formularios de entrada; el portal exige sesión de cliente.
    await fails(post(visitor, '/public/track', { number: ticket.number, code: 'ABCDEFGH' }), 404);
    await fails(get(visitor, '/public/intake/cualquiera'), 404);
    await fails(get(visitor, '/portal/tickets'), 401);
    await fails(get(visitor, '/tickets'), 401);
    // Tampoco leyendo o escribiendo directamente en Firestore.
    const trackingId = (await getDoc(doc(admin.ctx.db, 'tickets', ticket.id))).data()!.trackingId as string;
    expect(trackingId).toBeTruthy();
    await expect(getDoc(doc(visitor.ctx.db, 'tracking', trackingId))).rejects.toMatchObject({ code: 'permission-denied' });
    for (const col of ['submissions', 'inbox', 'tracking', 'intakeForms', 'portalClients']) {
      await expect(setDoc(doc(visitor.ctx.db, col, `x${unique()}xxxxxxxxxxxxxxxxxxxx`), { status: 'PENDIENTE' })).rejects.toMatchObject({ code: 'permission-denied' });
    }
    await expect(getDoc(doc(visitor.ctx.db, 'clients', client.id))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(visitor.ctx.db, 'tickets', ticket.id))).rejects.toMatchObject({ code: 'permission-denied' });
    // Las colecciones retiradas siguen cerradas también para el personal.
    await expect(setDoc(doc(recepcion.ctx.db, 'submissions', `x${unique()}`), { ticketId: ticket.id })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('las cuentas de cliente solo se crean desde la ficha del cliente', async () => {
    await fails(post(admin, '/users', { email: `cli.${unique()}@example.com`, name: 'Cliente', role: 'CLIENTE', password: PASSWORD }), 400);
  });

  it('una cuenta de cliente sin ficha vinculada no puede entrar ni aparece en Usuarios', async () => {
    const sdk = initializeApp({ projectId: PROJECT }, `portal-antiguo-${unique()}`);
    const email = `portal.${unique()}@example.com`;
    const { uid } = await getAdminAuth(sdk).createUser({ email, password: PASSWORD });
    await getAdminFirestore(sdk).doc(`users/${uid}`).set({ email, name: 'Cliente sin ficha', role: 'CLIENTE', active: true, clientId: null, revokedAt: null, createdAt: new Date().toISOString() });
    const b = session();
    await expect(post(b, '/auth/login', { email, password: PASSWORD })).rejects.toMatchObject({ status: 403, message: expect.stringContaining('no tiene acceso') });
    await fails(get(b, '/auth/me'), 401);
    expect((await get(admin, '/users?pageSize=200')).items.map((u: Any) => u.email)).not.toContain(email);
    await deleteApp(sdk);
  });

  it('la ficha del cliente solo guarda nombre, correo, centro y observaciones', async () => {
    const center = `Centro ${unique()}`;
    const c = await post(recepcion, '/clients', { name: 'Ana Pérez', email: 'ana.perez@example.com', center, notes: 'Planta 2', phone: '600000000', taxId: '12345678Z', address: 'C/ Falsa 1' });
    const raw = (await getDoc(doc(admin.ctx.db, 'clients', c.id))).data()!;
    expect(Object.keys(raw).sort()).toEqual(['anonymizedAt', 'active', 'branchId', 'center', 'code', 'createdAt', 'email', 'name', 'notes', 'updatedAt'].sort());
    expect(await get(recepcion, '/clients/centers')).toContain(center);
    expect((await get(recepcion, `/clients?center=${encodeURIComponent(center)}`)).items.map((x: Any) => x.id)).toEqual([c.id]);
    expect((await get(recepcion, `/search?q=${encodeURIComponent(center)}`)).clients.map((x: Any) => x.id)).toContain(c.id);
    // Una ficha con datos de versiones anteriores los pierde al editarla.
    await updateDoc(doc(admin.ctx.db, 'clients', c.id), { phone: '600000000', taxId: '12345678Z' });
    await patch(recepcion, `/clients/${c.id}`, { notes: 'Planta 3' });
    const edited = (await getDoc(doc(admin.ctx.db, 'clients', c.id))).data()!;
    expect(edited.phone).toBeUndefined();
    expect(edited.taxId).toBeUndefined();
    expect(edited.notes).toBe('Planta 3');
  });
});

/** Da acceso al portal a la ficha del cliente y devuelve la sesión del cliente ya iniciada. */
async function portalLogin(clientId: string, email = `portal.${unique()}@example.com`) {
  const r = await post(recepcion, `/clients/${clientId}/portal-users`, { email, name: 'Persona del cliente' });
  expect(r.emailSent).toBe(true);
  const sdk = initializeApp({ projectId: PROJECT }, `portal-${unique()}`);
  await getAdminAuth(sdk).updateUser(r.user.id, { password: PASSWORD }); // como si eligiera su contraseña
  await deleteApp(sdk);
  return { b: await login(email), userId: r.user.id as string, email };
}

describe('portal de clientes', () => {
  it('el cliente ve solo lo suyo, sin datos internos', async () => {
    const mine = await repair({ internalNotes: 'NOTA-INTERNA-PORTAL', publicNotes: 'Lo revisamos esta semana' });
    const other = await repair();
    const { b } = await portalLogin(mine.client.id);
    const me = (await get(b, '/auth/me')).user;
    expect(me.role).toBe('CLIENTE');
    expect(me.clientId).toBe(mine.client.id);
    expect(me.privacyAccepted).toBe(false);
    expect((await post(b, '/auth/accept-privacy')).user.privacyAccepted).toBe(true);

    const list = await get(b, '/portal/tickets');
    expect(list.map((t: Any) => t.number)).toEqual([mine.ticket.number]);
    const view = await get(b, `/portal/tickets/${list[0].id}`);
    expect(view.publicNotes).toBe('Lo revisamos esta semana');
    expect(JSON.stringify(view)).not.toContain('NOTA-INTERNA-PORTAL');
    const summary = await get(b, '/portal/summary');
    expect(summary.client.name).toBe(mine.client.name);
    expect(summary.stats.open).toBe(1);
    expect((await get(b, '/portal/devices')).map((d: Any) => d.id)).toEqual([mine.device.id]);

    // Nada de otros clientes ni de la parte del personal.
    const otherTracking = (await getDoc(doc(admin.ctx.db, 'tickets', other.ticket.id))).data()!.trackingId as string;
    await fails(get(b, `/portal/tickets/${otherTracking}`), 404);
    await expect(getDoc(doc(b.ctx.db, 'tracking', otherTracking))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(b.ctx.db, 'portalClients', other.client.id))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(b.ctx.db, 'tickets', mine.ticket.id))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(b.ctx.db, 'clients', mine.client.id))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(b.ctx.db, 'secrets', mine.ticket.id))).rejects.toMatchObject({ code: 'permission-denied' });
    await fails(get(b, '/tickets'), 403);
    await fails(get(b, '/clients'), 403);
    // No puede cambiarse de cliente ni de rol.
    await expect(updateDoc(doc(b.ctx.db, 'users', me.id), { clientId: other.client.id })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(updateDoc(doc(b.ctx.db, 'users', me.id), { role: 'ADMIN' })).rejects.toMatchObject({ code: 'permission-denied' });
    // Ni enviar un mensaje en la reparación de otro.
    await fails(post(b, `/portal/tickets/${otherTracking}/messages`, { body: 'Hola' }), 404);
    await expect(setDoc(doc(b.ctx.db, 'tracking', otherTracking, 'messages', `m${unique()}`), { fromClient: true, body: 'x', author: null, uid: me.id, readAt: null, createdAt: new Date().toISOString() })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('mensajes, fotos visibles y respuesta al presupuesto desde el portal', async () => {
    const { client, ticket } = await repair();
    const { b } = await portalLogin(client.id);
    const [{ id: tid }] = await get(b, '/portal/tickets');

    // Mensaje del cliente: lo registra una sesión del personal y avisa en la reparación.
    await post(b, `/portal/tickets/${tid}/messages`, { body: '¿Cuándo estará listo?' });
    await until(async () => (await get(recepcion, '/tickets?pageSize=200')).items.find((x: Any) => x.id === ticket.id).unreadClientMessages === 1);
    const seen = await get(recepcion, `/tickets/${ticket.id}`);
    expect(seen.unreadClientMessages).toBe(1);
    expect(seen.messages.map((m: Any) => [m.fromClient, m.body])).toEqual([[true, '¿Cuándo estará listo?']]);
    expect(seen.activities.some((a: Any) => a.content === 'Nuevo mensaje del cliente en el portal')).toBe(true);
    await post(recepcion, `/tickets/${ticket.id}/messages`, { body: 'Mañana por la tarde', notify: true });
    expect((await get(recepcion, `/tickets/${ticket.id}`)).unreadClientMessages).toBe(0);
    const thread = (await get(b, `/portal/tickets/${tid}`)).messages;
    expect(thread.map((m: Any) => [m.fromClient, m.body, m.author])).toEqual([
      [true, '¿Cuándo estará listo?', null],
      [false, 'Mañana por la tarde', 'Recepción'],
    ]);
    const mails = await get(recepcion, `/communications/messages?ticketId=${ticket.id}`);
    expect(mails.items.some((m: Any) => m.event === 'MENSAJE_SAT' && m.body.includes('Mañana por la tarde'))).toBe(true);

    // Notas y fotos: solo las marcadas como visibles.
    await post(recepcion, `/tickets/${ticket.id}/notes`, { content: 'Pieza pedida al proveedor', isPublic: true });
    await post(recepcion, `/tickets/${ticket.id}/notes`, { content: 'NOTA-PRIVADA', isPublic: false });
    const blob = await (await fetch(PNG)).blob();
    const file = (name: string) => new File([blob], name, { type: 'image/png' });
    await recepcion.request('POST', `/tickets/${ticket.id}/attachments`, { files: [file('visible.png')], fields: { kind: 'FOTO_RECEPCION', isPublic: 'true' } });
    await recepcion.request('POST', `/tickets/${ticket.id}/attachments`, { files: [file('oculta.png')], fields: { kind: 'FOTO_RECEPCION', isPublic: 'false' } });
    const view = await get(b, `/portal/tickets/${tid}`);
    expect(view.activities.map((a: Any) => a.content)).toContain('Pieza pedida al proveedor');
    expect(JSON.stringify(view)).not.toContain('NOTA-PRIVADA');
    expect(view.attachments.map((a: Any) => a.filename)).toEqual(['visible.png']);
    expect(await b.request('GET', `/files/${view.attachments[0].id}`)).toBeInstanceOf(FileResult);
    const hidden = (await get(recepcion, `/tickets/${ticket.id}`)).attachments.find((a: Any) => a.filename === 'oculta.png');
    await expect(b.request('GET', `/files/${hidden.id}`)).rejects.toBeTruthy();

    // Presupuesto: el borrador no se ve; al enviarlo, el cliente lo consulta y lo aprueba.
    const q = await post(recepcion, '/quotes', { clientId: client.id, ticketId: ticket.id, lines: [{ type: 'SERVICIO', description: 'Cambio de batería', quantity: 1, unitPrice: 80 }] });
    expect(await get(b, '/portal/quotes')).toEqual([]);
    await post(recepcion, `/quotes/${q.id}/send`, { sendEmail: true });
    const pq = await get(b, `/portal/quotes/${q.id}`);
    expect(pq.total).toBe(80);
    expect(pq.taxTotal).toBeUndefined();
    expect(await b.request('GET', `/portal/quotes/${q.id}/pdf`)).toBeInstanceOf(FileResult);
    await until(async () => (await get(recepcion, `/quotes/${q.id}`)).status === 'PENDIENTE_APROBACION');
    await fails(post(b, `/portal/quotes/${q.id}/decision`, { decision: 'APROBADO', name: 'Ana', accept: false }), 400);
    await post(b, `/portal/quotes/${q.id}/decision`, { decision: 'APROBADO', name: 'Ana', comment: 'Adelante', accept: true });
    expect((await get(b, `/portal/quotes/${q.id}`)).pendingDecision).toMatchObject({ decision: 'APROBADO', name: 'Ana' });
    await fails(post(b, `/portal/quotes/${q.id}/decision`, { decision: 'RECHAZADO', name: 'Ana', accept: false }), 409);
    const done = await until(async () => {
      const x = await get(recepcion, `/quotes/${q.id}`);
      return x.status === 'APROBADO' && x;
    });
    expect(done.decisionName).toBe('Ana');
    expect(done.events.find((e: Any) => e.type === 'APROBADO').channel).toBe('PORTAL');
    expect((await get(recepcion, `/tickets/${ticket.id}`)).status).toBe('PRESUPUESTO_APROBADO');
    expect((await get(b, `/portal/tickets/${tid}`)).status).toBe('PRESUPUESTO_APROBADO');
    // Ya respondido: la bandeja no admite otra respuesta.
    await expect(setDoc(doc(b.ctx.db, 'inbox', `decision_${q.id}`), { type: 'DECISION', quoteId: q.id })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('se puede desactivar el acceso y anonimizar borra las cuentas del portal', async () => {
    const client = await post(recepcion, '/clients', { name: `Cliente ${unique()}`, email: `c.${unique()}@example.com`, center: 'Centro' });
    const { b, userId, email } = await portalLogin(client.id);
    expect((await get(recepcion, `/clients/${client.id}`)).users.map((u: Any) => u.email)).toEqual([email]);
    await patch(recepcion, `/clients/${client.id}/portal-users/${userId}`, { active: false });
    await expect(login(email)).rejects.toMatchObject({ status: 403 });
    await expect(get(b, '/portal/tickets')).rejects.toBeTruthy();
    await patch(recepcion, `/clients/${client.id}/portal-users/${userId}`, { active: true });
    await post(admin, `/clients/${client.id}/anonymize`, { confirm: true });
    await expect(login(email)).rejects.toBeTruthy();
    expect((await get(admin, `/clients/${client.id}`)).users.every((u: Any) => !u.active)).toBe(true);
  });

  it('prepara la vista del portal de las reparaciones registradas sin ella', async () => {
    const { client, ticket } = await repair();
    const q = await post(recepcion, '/quotes', { clientId: client.id, ticketId: ticket.id, lines: [{ type: 'SERVICIO', description: 'Limpieza', quantity: 1, unitPrice: 20 }] });
    await post(recepcion, `/quotes/${q.id}/send`, { sendEmail: false });
    // Como un ticket y un presupuesto del periodo de uso solo interno.
    const sdk = initializeApp({ projectId: PROJECT }, `legado-${unique()}`);
    const fs = getAdminFirestore(sdk);
    const { FieldValue } = await import('firebase-admin/firestore');
    const old = (await fs.doc(`tickets/${ticket.id}`).get()).get('trackingId') as string;
    await fs.recursiveDelete(fs.doc(`tracking/${old}`));
    await fs.doc(`tickets/${ticket.id}`).update({ trackingId: FieldValue.delete(), trackingCode: FieldValue.delete() });
    await fs.doc(`quotes/${q.id}`).update({ trackingId: null });
    await fs.doc(`portalQuotes/${q.id}`).delete();
    await fs.doc(`portalClients/${client.id}`).delete();
    await fs.doc('meta/portal').delete();
    await deleteApp(sdk);

    const { b } = await portalLogin(client.id);
    // La sincronización la hace la primera sesión del personal que se abre (o el mantenimiento).
    await post(admin, '/maintenance/run');
    const [t] = await get(b, '/portal/tickets');
    expect(t.number).toBe(ticket.number);
    expect(t.pendingQuotes).toBe(1);
    expect((await get(b, `/portal/tickets/${t.id}`)).quotes.map((x: Any) => x.id)).toEqual([q.id]);
    expect((await get(b, '/portal/summary')).client.name).toBe(client.name);
    // Una segunda pasada no cambia el identificador.
    await post(admin, '/maintenance/run');
    expect((await get(b, '/portal/tickets'))[0].id).toBe(t.id);
  });
});

describe('protección de datos', () => {
  it('anonimizar borra el nombre del cliente también en sus equipos y presupuestos', async () => {
    const name = `Persona ${unique()}`;
    const c = await post(admin, '/clients', { name, email: `p.${unique()}@example.com`, center: 'Residencia' });
    const d = await post(admin, '/devices', { clientId: c.id, categoryId, brand: 'HP', model: 'ProBook', serialNumber: `SN${unique()}` });
    const q = await post(admin, '/quotes', { clientId: c.id, lines: [{ type: 'SERVICIO', description: 'Revisión', quantity: 1, unitPrice: 15 }] });
    await post(admin, `/clients/${c.id}/anonymize`, { confirm: true });
    const after = await get(admin, `/clients/${c.id}`);
    expect(after.email).toBeNull();
    expect(after.center).toBeNull();
    expect(JSON.stringify(await get(admin, `/devices/${d.id}`))).not.toContain(name);
    expect(JSON.stringify(await get(admin, `/quotes/${q.id}`))).not.toContain(name);
    expect(JSON.stringify(await get(admin, '/devices?pageSize=200'))).not.toContain(name);
    expect(JSON.stringify(await get(admin, '/quotes?pageSize=200'))).not.toContain(name);
  });
});

describe('presupuestos', () => {
  it('se calculan sin impuestos y la respuesta del cliente la registra el personal', async () => {
    const { client, ticket } = await repair();
    const lines = [
      { type: 'SERVICIO', description: 'Cambio de pantalla', quantity: 1, unitPrice: 120 },
      { type: 'REPUESTO', description: 'Tornillos', quantity: 4, unitPrice: 0.5, discountPct: 50 },
    ];
    const q = await post(tech1, '/quotes', { clientId: client.id, ticketId: ticket.id, lines });
    expect(q.total).toBe(121);
    expect(q.taxTotal).toBeUndefined();
    expect(q.lines[0].taxRate).toBeUndefined();
    await fails(post(tech1, `/quotes/${q.id}/send`, {}), 403);
    await expect(updateDoc(doc(tech1.ctx.db, 'quotes', q.id), { status: 'ENVIADO' })).rejects.toMatchObject({ code: 'permission-denied' });
    await post(recepcion, `/quotes/${q.id}/send`, { sendEmail: true });
    expect((await get(recepcion, `/tickets/${ticket.id}`)).status).toBe('PRESUPUESTO_ENVIADO');
    const pdf = await recepcion.request('GET', `/quotes/${q.id}/pdf`);
    expect(pdf).toBeInstanceOf(FileResult);
    await fails(post(tech1, `/quotes/${q.id}/decision`, { decision: 'APROBADO', channel: 'EMAIL', name: 'Titular' }), 403);
    const done = await post(recepcion, `/quotes/${q.id}/decision`, { decision: 'APROBADO', channel: 'EMAIL', name: 'Titular' });
    expect(done.status).toBe('APROBADO');
    expect(done.decisionName).toBe('Titular');
    expect(done.events.map((e: Any) => e.type)).toEqual(expect.arrayContaining(['ENVIADO', 'APROBADO']));
    expect((await get(recepcion, `/tickets/${ticket.id}`)).status).toBe('PRESUPUESTO_APROBADO');
    await fails(post(recepcion, `/quotes/${q.id}/decision`, { decision: 'RECHAZADO', channel: 'EMAIL', name: 'Otro' }), 409);
    // El aviso al cliente queda preparado por correo, sin otros canales.
    const msgs = await get(recepcion, `/communications/messages?ticketId=${ticket.id}`);
    expect(msgs.items.length).toBeGreaterThan(0);
    expect(msgs.items.every((m: Any) => m.channel === 'EMAIL' && m.recipient === client.email)).toBe(true);
  });

  it('desde la reparación propone los materiales usados, sin mano de obra', async () => {
    const { client, ticket } = await repair();
    await post(tech1, `/tickets/${ticket.id}/accept`);
    await post(tech1, `/tickets/${ticket.id}/materials`, { description: 'Pasta térmica', quantity: 1, unitPrice: 6 });
    const q = await post(recepcion, '/quotes', { clientId: client.id, ticketId: ticket.id, fromTicket: true, lines: [] });
    expect(q.lines.map((l: Any) => [l.type, l.description])).toEqual([['REPUESTO', 'Pasta térmica']]);
    expect(q.total).toBe(6);
  });

  it('caduca automáticamente los presupuestos vencidos', async () => {
    const { client, ticket } = await repair();
    const q = await post(recepcion, '/quotes', { clientId: client.id, ticketId: ticket.id, lines: [{ type: 'SERVICIO', description: 'X', quantity: 1, unitPrice: 10 }] });
    await post(recepcion, `/quotes/${q.id}/send`, { sendEmail: false });
    await updateDoc(doc(admin.ctx.db, 'quotes', q.id), { validUntil: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    const qi = (await getDoc(doc(admin.ctx.db, 'quoteIndex', q.indexKey ?? new Date().toISOString().slice(0, 7)))).data()!;
    await updateDoc(doc(admin.ctx.db, 'quoteIndex', q.indexKey ?? new Date().toISOString().slice(0, 7)), { [`items.${q.id}.validUntil`]: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    expect(qi).toBeTruthy();
    await post(admin, '/maintenance/run');
    expect((await get(recepcion, `/quotes/${q.id}`)).status).toBe('CADUCADO');
  });
});

describe('auditoría y comunicaciones', () => {
  it('la auditoría es de solo añadir y la consulta administración', async () => {
    const log = await get(admin, '/audit?pageSize=50');
    expect(log.items.length).toBeGreaterThan(0);
    await fails(get(recepcion, '/audit'), 403);
    const id = log.items[0].id;
    await expect(updateDoc(doc(admin.ctx.db, 'audit', id), { summary: 'cambiado' })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('las comunicaciones al cliente quedan pendientes de envío manual', async () => {
    const list = await get(recepcion, '/communications/messages?status=PENDIENTE');
    expect(list.items.length).toBeGreaterThan(0);
    const m = list.items[0];
    expect(m.body).toBeTruthy();
    await post(recepcion, `/communications/messages/${m.id}/sent`);
    const after = await get(recepcion, '/communications/messages?status=ENVIADO');
    expect(after.items.some((x: Any) => x.id === m.id)).toBe(true);
  });

  it('exporta una copia de seguridad sin los códigos de acceso', async () => {
    const r = (await admin.request('POST', '/backups', { includeFiles: false })) as FileResult;
    const data = JSON.parse(await r.blob.text());
    expect(data.format).toBe('satgest-firestore');
    expect(Object.keys(data.collections.tickets).length).toBeGreaterThan(3);
    expect(data.collections.secrets).toBeUndefined();
    await fails(recepcion.request('POST', '/backups', {}), 403);
  });

  it('restaura una copia con el script de restauración (fechas, archivos y cuentas)', async () => {
    const before = await get(admin, '/tickets?pageSize=100');
    const r = (await admin.request('POST', '/backups', { includeFiles: true })) as FileResult;
    const file = join(mkdtempSync(join(tmpdir(), 'satgest-')), 'copia.json');
    writeFileSync(file, await r.blob.text());

    // Una cuenta de acceso que ya no existe en el proyecto de destino se vuelve a crear sin contraseña.
    const adminSdk = initializeApp({ projectId: PROJECT }, `restaurar-${unique()}`);
    const fs = getAdminFirestore(adminSdk);
    const tech2Uid = (await get(tech2, '/auth/me')).user.id as string;
    await getAdminAuth(adminSdk).deleteUser(tech2Uid);

    const script = fileURLToPath(new URL('../../../scripts/restaurar-copia.mjs', import.meta.url));
    const env = { ...process.env, FIRESTORE_EMULATOR_HOST: FS_HOST, FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST };
    const run = (args: string[]) => promisify(execFile)(process.execPath, [script, '--copia', file, '--proyecto', PROJECT, '--si', ...args], { env });

    // Sin --vaciar no sobrescribe un proyecto con datos.
    await expect(run([])).rejects.toMatchObject({ stderr: expect.stringContaining('ya tiene datos') });

    const out = await run(['--vaciar']);
    expect(out.stdout).toContain('Restauración terminada');
    expect(out.stdout).toContain('Se han creado 1 cuentas');

    // Las fechas vuelven con su tipo (las reglas comparan algunas con la hora del servidor).
    const audit = await fs.collection('audit').limit(1).get();
    expect(audit.docs[0]!.get('createdAt')).toBeInstanceOf(AdminTimestamp);
    expect((await getAdminAuth(adminSdk).getUser(tech2Uid)).email).toBeTruthy();

    // Se puede volver a entrar y los datos están completos.
    const again = await login('admin@example.com');
    const after = await get(again, '/tickets?pageSize=100');
    expect(after.total).toBe(before.total);
    const t = before.items[0];
    expect((await get(again, `/tickets/${t.id}`)).number).toBe(t.number);
    expect((await get(again, '/audit')).items.length).toBeGreaterThan(0);
    await deleteApp(adminSdk);
  });
});
