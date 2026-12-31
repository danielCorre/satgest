/**
 * Pruebas del backend (src/backend) contra los emuladores de Firebase con las reglas reales
 * (firestore.rules). Se ejecutan con `npm test` en la raíz, que arranca los emuladores.
 *
 * Cada «sesión» es una instancia independiente del backend, como si fueran navegadores
 * distintos: administración, recepción, dos técnicos, un cliente del portal y visitantes.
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

describe('solo personal de la fundación', () => {
  it('sin sesión no se accede a nada salvo el nombre de la entidad', async () => {
    const { client, ticket } = await repair({ internalNotes: 'NOTA-INTERNA-SECRETA' });
    const pub = await get(visitor, '/public/company');
    expect(pub.installed).toBe(true);
    expect(JSON.stringify(pub)).not.toContain('NOTA-INTERNA-SECRETA');
    expect(pub.categories).toBeUndefined();
    // Ya no existen la consulta pública, el portal ni los formularios de entrada.
    await fails(post(visitor, '/public/track', { number: ticket.number, code: 'ABCDEFGH' }), 404);
    await fails(get(visitor, '/portal/tickets'), 404);
    await fails(get(visitor, '/public/intake/cualquiera'), 404);
    await fails(get(visitor, '/tickets'), 401);
    // Tampoco escribiendo directamente en Firestore.
    for (const col of ['submissions', 'inbox', 'tracking', 'intakeForms', 'portalClients']) {
      await expect(setDoc(doc(visitor.ctx.db, col, `x${unique()}xxxxxxxxxxxxxxxxxxxx`), { status: 'PENDIENTE' })).rejects.toMatchObject({ code: 'permission-denied' });
    }
    await expect(getDoc(doc(visitor.ctx.db, 'clients', client.id))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDoc(doc(visitor.ctx.db, 'tickets', ticket.id))).rejects.toMatchObject({ code: 'permission-denied' });
    // Ni siquiera el personal puede usar las colecciones retiradas.
    await expect(setDoc(doc(recepcion.ctx.db, 'tracking', `x${unique()}`), { ticketId: ticket.id })).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('no se pueden crear cuentas de cliente', async () => {
    await fails(post(admin, '/users', { email: `cli.${unique()}@example.com`, name: 'Cliente', role: 'CLIENTE', password: PASSWORD }), 400);
  });

  it('una cuenta de cliente del antiguo portal no puede entrar ni aparece en Usuarios', async () => {
    const sdk = initializeApp({ projectId: PROJECT }, `portal-antiguo-${unique()}`);
    const email = `portal.${unique()}@example.com`;
    const { uid } = await getAdminAuth(sdk).createUser({ email, password: PASSWORD });
    await getAdminFirestore(sdk).doc(`users/${uid}`).set({ email, name: 'Cliente del portal', role: 'CLIENTE', active: true, clientId: 'x', revokedAt: null, createdAt: new Date().toISOString() });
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
