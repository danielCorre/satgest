import request from 'supertest';
import type { Response } from 'supertest';
import { createApp } from '../src/app.js';
import { ADMIN } from './test-env.js';

export const app = createApp();

/** Cliente HTTP con sesión (cookie) y token CSRF, como el navegador. */
export interface Session {
  user: { id: string; role: string; email: string; mustChangePassword: boolean };
  get: (url: string) => Promise<Response>;
  post: (url: string, body?: unknown) => Promise<Response>;
  put: (url: string, body?: unknown) => Promise<Response>;
  patch: (url: string, body?: unknown) => Promise<Response>;
  del: (url: string) => Promise<Response>;
}

export const anon = () => request(app);

export async function login(email: string, password: string): Promise<Session> {
  const agent = request.agent(app);
  const r = await agent.post('/api/auth/login').send({ email, password });
  if (r.status !== 200) throw new Error(`login ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  const csrf: string = r.body.csrfToken;
  const url = (u: string) => (u.startsWith('/api') ? u : `/api${u}`);
  return {
    user: r.body.user,
    get: (u) => agent.get(url(u)),
    post: (u, b) => agent.post(url(u)).set('X-CSRF-Token', csrf).send(b as object),
    put: (u, b) => agent.put(url(u)).set('X-CSRF-Token', csrf).send(b as object),
    patch: (u, b) => agent.patch(url(u)).set('X-CSRF-Token', csrf).send(b as object),
    del: (u) => agent.delete(url(u)).set('X-CSRF-Token', csrf),
  };
}

export const loginAdmin = () => login(ADMIN.email, ADMIN.password);

let seq = 0;
/** Sufijo único por ejecución para correos, números de serie, etc. */
export const uid = () => `${Date.now().toString(36)}${(seq++).toString(36)}`;

/** DNI español válido (letra de control correcta) y distinto en cada llamada. */
export function dni() {
  const n = 10_000_000 + Math.floor(Math.random() * 89_999_999);
  return `${n}${'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23]}`;
}

export function expectStatus(r: Response, status: number) {
  if (r.status !== status) throw new Error(`Esperado ${status}, recibido ${r.status}: ${JSON.stringify(r.body).slice(0, 500)}`);
  return r.body;
}

/** Crea un usuario del personal y devuelve su sesión con la contraseña ya cambiada. */
export async function staff(admin: Session, role: 'TECNICO' | 'RECEPCION' | 'RESPONSABLE_TECNICO' | 'ADMIN') {
  const email = `${role.toLowerCase()}.${uid()}@test.local`;
  const user = expectStatus(await admin.post('/users', { email, name: `${role} ${uid()}`, role, password: 'Inicial12345' }), 201);
  const first = await login(email, 'Inicial12345');
  expectStatus(await first.post('/auth/password', { currentPassword: 'Inicial12345', newPassword: 'Definitiva12345' }), 200);
  const s = await login(email, 'Definitiva12345');
  return Object.assign(s, { id: user.id as string });
}

/** Cliente + equipo + reparación (ticket) listos para trabajar. */
export async function repairFixture(admin: Session, ticketExtra: Record<string, unknown> = {}) {
  const client = expectStatus(
    await admin.post('/clients', { name: `Cliente ${uid()}`, taxId: dni(), email: `c.${uid()}@example.com`, phone: '600000000', address: 'C/ Prueba 1', postalCode: '28001', city: 'Madrid', privacyAccepted: true }),
    201,
  );
  const cats = expectStatus(await admin.get('/settings/device-categories'), 200) as { id: string; name: string }[];
  const device = expectStatus(await admin.post('/devices', { clientId: client.id, categoryId: cats[0]!.id, brand: 'Lenovo', model: 'T14', serialNumber: `SN${uid()}` }), 201);
  const ticket = expectStatus(await admin.post('/tickets', { clientId: client.id, deviceId: device.id, problemDescription: 'No enciende', ...ticketExtra }), 201);
  return { client, device, ticket };
}

export const line = (description: string, quantity: number, unitPrice: number, extra: Record<string, unknown> = {}) => ({
  type: 'SERVICIO',
  description,
  quantity,
  unitPrice,
  taxRate: 21,
  ...extra,
});
