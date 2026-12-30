import { beforeAll, describe, expect, it } from 'vitest';
import { expectStatus, login, loginAdmin, repairFixture, staff, uid, type Session } from './helpers.js';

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
    expect((await c.get('/invoices')).status).toBe(403);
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

describe('inventario', () => {
  let tech: Session & { id: string };
  beforeAll(async () => {
    tech = await staff(admin, 'TECNICO');
  });

  it('registra movimientos, impide stock negativo y avisa del mínimo', async () => {
    const p = expectStatus(await admin.post('/inventory/products', { name: `RAM 16GB ${uid()}`, purchasePrice: 30, salePrice: 55, minStock: 2, initialStock: 3 }), 201);
    expect(p.code).toMatch(/^ART-/);
    expect(p.stock).toBe(3);

    expectStatus(await admin.post('/inventory/movements', { productId: p.id, type: 'SALIDA', quantity: 1, reason: 'Venta mostrador' }), 201);
    expect((await admin.post('/inventory/movements', { productId: p.id, type: 'SALIDA', quantity: 10, reason: 'Excesiva' })).status).toBe(409);
    const low = expectStatus(await admin.get('/inventory/products?lowStock=true&pageSize=200'), 200);
    expect(low.items.some((x: { id: string }) => x.id === p.id)).toBe(true);

    const adj = await admin.post('/inventory/movements', { productId: p.id, type: 'AJUSTE', quantity: 5 });
    expect(adj.status).toBe(400); // el ajuste exige motivo
    expectStatus(await admin.post('/inventory/movements', { productId: p.id, type: 'AJUSTE', quantity: 5, reason: 'Recuento' }), 201);
    const after = expectStatus(await admin.get(`/inventory/products/${p.id}`), 200);
    expect(after.stock).toBe(5);
    expect(after.movements.map((m: { type: string }) => m.type)).toEqual(expect.arrayContaining(['ENTRADA', 'SALIDA', 'AJUSTE']));
  });

  it('el material usado en una reparación descuenta stock y se devuelve al quitarlo', async () => {
    const p = expectStatus(await admin.post('/inventory/products', { name: `Pasta térmica ${uid()}`, salePrice: 8, initialStock: 4 }), 201);
    const { ticket } = await repairFixture(admin);
    expectStatus(await tech.post(`/tickets/${ticket.id}/accept`, {}), 200);
    const m = expectStatus(await tech.post(`/tickets/${ticket.id}/materials`, { productId: p.id, quantity: 1 }), 201);
    let prod = expectStatus(await admin.get(`/inventory/products/${p.id}`), 200);
    expect(prod.stock).toBe(3);
    expect(prod.movements[0].type).toBe('CONSUMO_TICKET');
    expect((await tech.post(`/tickets/${ticket.id}/materials`, { productId: p.id, quantity: 50 })).status).toBe(409);

    expectStatus(await tech.del(`/tickets/${ticket.id}/materials/${m.id}`), 200);
    prod = expectStatus(await admin.get(`/inventory/products/${p.id}`), 200);
    expect(prod.stock).toBe(4);
  });
});
