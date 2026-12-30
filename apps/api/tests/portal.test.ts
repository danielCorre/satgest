import { beforeAll, describe, expect, it } from 'vitest';
import { expectStatus, login, loginAdmin, repairFixture, uid, type Session } from './helpers.js';

let admin: Session;
beforeAll(async () => {
  admin = await loginAdmin();
});

/** Da acceso al portal a un cliente y devuelve su sesión ya activada. */
async function portalUser(clientId: string) {
  const email = `portal.${uid()}@example.com`;
  const r = expectStatus(await admin.post(`/clients/${clientId}/portal-users`, { email, name: 'Titular' }), 201);
  const token = (r.activationLink as string).split('/').pop();
  const anonymous = await import('./helpers.js').then((m) => m.anon());
  expectStatus(await anonymous.post('/api/auth/reset-password').send({ token, password: 'Portal123456', acceptPrivacy: true }), 200);
  return login(email, 'Portal123456');
}

describe('portal del cliente', () => {
  it('cada cliente ve solo sus reparaciones y no accede a la API interna', async () => {
    const mine = await repairFixture(admin);
    const other = await repairFixture(admin);
    const c = await portalUser(mine.client.id);

    const list = expectStatus(await c.get('/portal/tickets'), 200) as { id: string }[];
    expect(list.map((t) => t.id)).toEqual([mine.ticket.id]);
    expect((await c.get(`/portal/tickets/${mine.ticket.id}`)).status).toBe(200);
    expect((await c.get(`/portal/tickets/${other.ticket.id}`)).status).toBe(404);

    expect((await c.get('/clients')).status).toBe(403);
    expect((await c.get(`/tickets/${mine.ticket.id}`)).status).toBe(403);
    expect((await c.get('/quotes')).status).toBe(403);
  });

  it('el enlace de activación es de un solo uso', async () => {
    const { client } = await repairFixture(admin);
    const r = expectStatus(await admin.post(`/clients/${client.id}/portal-users`, { email: `once.${uid()}@example.com`, name: 'Titular' }), 201);
    const token = (r.activationLink as string).split('/').pop();
    const { anon } = await import('./helpers.js');
    expectStatus(await anon().post('/api/auth/reset-password').send({ token, password: 'Portal123456', acceptPrivacy: true }), 200);
    expect((await anon().post('/api/auth/reset-password').send({ token, password: 'Otra1234567', acceptPrivacy: true })).status).toBe(400);
  });

  it('el cliente aprueba su presupuesto desde el portal', async () => {
    const { client, ticket } = await repairFixture(admin);
    const q = expectStatus(await admin.post('/quotes', { clientId: client.id, ticketId: ticket.id, lines: [{ type: 'SERVICIO', description: 'Reparación', quantity: 1, unitPrice: 50, taxRate: 21 }] }), 201);
    expectStatus(await admin.post(`/quotes/${q.id}/send`, { sendEmail: false }), 200);
    const c = await portalUser(client.id);
    expectStatus(await c.post(`/portal/quotes/${q.id}/decision`, { decision: 'APROBADO', name: 'Titular', accept: true }), 200);
    expect(expectStatus(await admin.get(`/quotes/${q.id}`), 200).status).toBe('APROBADO');
  });
});
