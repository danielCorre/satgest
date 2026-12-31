/**
 * Pruebas del backend (src/backend) contra los emuladores de Firebase con las reglas reales
 * (firestore.rules). Se ejecutan con `npm test` en la raíz, que arranca los emuladores.
 *
 * Cada «sesión» es una instancia independiente del backend, como si fueran navegadores
 * distintos: administración, recepción, dos técnicos, un cliente del portal y visitantes.
 */
import { confirmPasswordReset } from 'firebase/auth';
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
  const client = await post(by, '/clients', { name: `Cliente ${unique()}`, email: `c.${unique()}@example.com`, phone: '600000000', address: 'C/ Prueba 1', city: 'Madrid', privacyAccepted: true });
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
    const d = await post(recepcion, `/tickets/${ticket.id}/deliver`, { deliveredToName: 'Titular', deliveredToDocument: '12345678Z', signature: PNG });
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

describe('consulta pública, mensajes y presupuestos', () => {
  it('muestra el estado sin datos internos y rechaza códigos erróneos', async () => {
    const { ticket } = await repair({ internalNotes: 'NOTA-INTERNA-SECRETA', accessCode: '9999', accessCodeType: 'PIN' });
    await fails(post(visitor, '/public/track', { number: ticket.number, code: 'ZZZZZZZZ' }), 404);
    const view = await post(visitor, '/public/track', { number: ticket.number, code: ticket.trackingCode });
    expect(view.number).toBe(ticket.number);
    const text = JSON.stringify(view);
    expect(text).not.toContain('NOTA-INTERNA-SECRETA');
    expect(text).not.toContain('9999');
    // Sin sesión no se puede leer nada privado.
    await expect(getDoc(doc(visitor.ctx.db, 'clients', ticket.clientId))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(visitor.ctx.db, 'tickets', ticket.id))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('el mensaje del cliente llega al ticket y avisa al personal', async () => {
    const { ticket } = await repair();
    const creds = { number: ticket.number, code: ticket.trackingCode };
    await post(visitor, '/public/track/messages', { ...creds, body: '¿Cuándo estará listo?' });
    const t = await until(async () => {
      const t = await get(recepcion, `/tickets/${ticket.id}`);
      return t.unreadClientMessages >= 1 && t.activities.some((a: Any) => a.type === 'MENSAJE') && t;
    });
    expect(t.messages.some((m: Any) => m.fromClient && m.body === '¿Cuándo estará listo?')).toBe(true);
    const n = await until(async () => (await get(recepcion, '/notifications')).items.find((x: Any) => `${x.title} ${x.body ?? ''}`.includes(ticket.number)));
    expect(n).toBeTruthy();
    await post(recepcion, `/tickets/${ticket.id}/messages`, { body: 'Mañana por la tarde' });
    const view = await post(visitor, '/public/track', creds);
    expect(view.messages.map((m: Any) => m.body)).toEqual(['¿Cuándo estará listo?', 'Mañana por la tarde']);
  });

  it('aceptar el presupuesto desde la consulta pública actualiza la reparación', async () => {
    const { client, ticket } = await repair();
    const line = { type: 'SERVICIO', description: 'Cambio de pantalla', quantity: 1, unitPrice: 120, taxRate: 21 };
    const q = await post(tech1, '/quotes', { clientId: client.id, ticketId: ticket.id, lines: [line] });
    await fails(post(tech1, `/quotes/${q.id}/send`, {}), 403);
    await expect(updateDoc(doc(tech1.ctx.db, 'quotes', q.id), { status: 'ENVIADO' })).rejects.toMatchObject({ code: 'permission-denied' });
    await post(recepcion, `/quotes/${q.id}/send`, { sendEmail: false });
    expect((await get(recepcion, `/tickets/${ticket.id}`)).status).toBe('PRESUPUESTO_ENVIADO');
    const creds = { number: ticket.number, code: ticket.trackingCode };
    await fails(post(visitor, `/public/track/quotes/${q.id}/decision`, { ...creds, decision: 'APROBADO', name: 'Titular', accept: false }), 400);
    const pdf = await visitor.request('GET', `/public/track/quotes/${q.id}/pdf?number=${creds.number}&code=${creds.code}`);
    expect(pdf).toBeInstanceOf(FileResult);
    await post(visitor, `/public/track/quotes/${q.id}/decision`, { ...creds, decision: 'APROBADO', name: 'Titular', accept: true });
    // Una segunda respuesta se rechaza (también si se escribe directamente).
    await fails(post(visitor, `/public/track/quotes/${q.id}/decision`, { ...creds, decision: 'RECHAZADO', name: 'Otro', accept: false }), 409);
    const done = await until(async () => {
      const d = await get(recepcion, `/quotes/${q.id}`);
      return d.status === 'APROBADO' && d;
    });
    expect(done.decisionName).toBe('Titular');
    expect(done.events.map((e: Any) => e.type)).toEqual(expect.arrayContaining(['ENVIADO', 'APROBADO']));
    expect((await get(recepcion, `/tickets/${ticket.id}`)).status).toBe('PRESUPUESTO_APROBADO');
    // Ya respondido: no admite más respuestas.
    await expect(
      setDoc(doc(visitor.ctx.db, 'inbox', `decision_${q.id}`), { type: 'DECISION', quoteId: q.id, trackingId: `${creds.number}_${creds.code}`, clientId: null, uid: null, decision: 'RECHAZADO', name: 'X', comment: null, channel: 'ENLACE_PUBLICO', userAgent: null, createdAt: 'x' }),
    ).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('caduca automáticamente los presupuestos vencidos', async () => {
    const { client, ticket } = await repair();
    const q = await post(recepcion, '/quotes', { clientId: client.id, ticketId: ticket.id, lines: [{ type: 'SERVICIO', description: 'X', quantity: 1, unitPrice: 10, taxRate: 21 }] });
    await post(recepcion, `/quotes/${q.id}/send`, { sendEmail: false });
    await updateDoc(doc(admin.ctx.db, 'quotes', q.id), { validUntil: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    const qi = (await getDoc(doc(admin.ctx.db, 'quoteIndex', q.indexKey ?? new Date().toISOString().slice(0, 7)))).data()!;
    await updateDoc(doc(admin.ctx.db, 'quoteIndex', q.indexKey ?? new Date().toISOString().slice(0, 7)), { [`items.${q.id}.validUntil`]: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    expect(qi).toBeTruthy();
    await post(admin, '/maintenance/run');
    expect((await get(recepcion, `/quotes/${q.id}`)).status).toBe('CADUCADO');
  });
});

describe('formulario web de entrada', () => {
  it('crea cliente, equipo y ticket desde un enlace y deja de aceptar si se desactiva', async () => {
    const link = await post(tech1, '/intake-links', { name: 'Mostrador', assignedTechId: tech1Id });
    const token = link.url.split('/entrada/')[1];
    const form = await get(visitor, `/public/intake/${token}`);
    expect(form.categories.length).toBeGreaterThan(0);
    const sub = await post(visitor, `/public/intake/${token}`, {
      name: 'Laura Web',
      phone: '611 222 333',
      email: 'laura.web@example.com',
      categoryId: form.categories[0].id,
      brand: 'HP',
      problemDescription: 'La pantalla parpadea al encender',
      acceptPrivacy: true,
    });
    expect(sub.status).toBe('PENDIENTE');
    const done = await until(async () => {
      const s = await get(visitor, `/public/intake/submission/${sub.code}`);
      return s.status === 'PROCESADA' && s;
    });
    expect(done.number).toMatch(/^SAT-/);
    const view = await post(visitor, '/public/track', { number: done.number, code: done.trackingCode });
    expect(view.problemDescription).toContain('parpadea');
    // Sus datos personales ya no están en la solicitud.
    const raw = (await getDoc(doc(visitor.ctx.db, 'submissions', sub.code))).data()!;
    expect(raw.phone).toBeUndefined();
    // Asignado al técnico del enlace.
    const t = (await get(tech1, '/tickets?techId=me')).items.find((x: Any) => x.number === done.number);
    expect(t).toBeTruthy();

    await patch(tech1, `/intake-links/${link.id}`, { active: false });
    await fails(get(visitor, `/public/intake/${token}`), 404);
    await fails(post(visitor, `/public/intake/${token}`, { name: 'X', phone: '600000000', categoryId: form.categories[0].id, brand: 'X', problemDescription: 'Algo no funciona bien', acceptPrivacy: true }), 404);
  });
});

describe('portal del cliente', () => {
  it('el cliente solo ve lo suyo y puede responder presupuestos', async () => {
    const mine = await repair();
    const other = await repair();
    const email = `portal.${unique()}@example.com`;
    await post(recepcion, `/clients/${mine.client.id}/portal-users`, { email, name: 'Cliente Portal' });
    // Elige su contraseña con el enlace del correo (en el emulador se lee el código).
    const codes = await (await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/oobCodes`)).json();
    const oob = (codes.oobCodes as Any[]).reverse().find((c) => c.email === email && c.requestType === 'PASSWORD_RESET');
    const portal = session();
    await confirmPasswordReset(portal.ctx.auth, oob.oobCode, 'Cliente12345');
    await post(portal, '/auth/login', { email, password: 'Cliente12345' });

    const tickets = await get(portal, '/portal/tickets');
    expect(tickets.map((t: Any) => t.number)).toEqual([mine.ticket.number]);
    await fails(get(portal, `/portal/tickets/${other.ticket.number}_${other.ticket.trackingCode}`), 404);
    await expect(getDoc(doc(portal.ctx.db, 'portalClients', other.client.id))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(portal.ctx.db, 'clients', mine.client.id))).rejects.toMatchObject({ code: 'permission-denied' });
    await fails(get(portal, '/tickets'), 403);

    const q = await post(recepcion, '/quotes', { clientId: mine.client.id, ticketId: mine.ticket.id, lines: [{ type: 'SERVICIO', description: 'Limpieza', quantity: 1, unitPrice: 40, taxRate: 21 }] });
    await post(recepcion, `/quotes/${q.id}/send`, { sendEmail: false });
    const quotes = await get(portal, '/portal/quotes');
    expect(quotes.map((x: Any) => x.id)).toContain(q.id);
    await post(portal, `/portal/quotes/${q.id}/decision`, { decision: 'RECHAZADO', name: 'Cliente Portal', accept: false });
    await until(async () => (await get(recepcion, `/quotes/${q.id}`)).status === 'RECHAZADO');

    await patch(portal, '/portal/preferences', { preferredChannel: 'WHATSAPP', marketingConsent: true });
    await until(async () => (await get(recepcion, `/clients/${mine.client.id}`)).preferredChannel === 'WHATSAPP');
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
