import { beforeAll, describe, expect, it } from 'vitest';
import { anon, expectStatus, line, loginAdmin, repairFixture, staff, type Session } from './helpers.js';

let admin: Session;
let tech: Session & { id: string };
beforeAll(async () => {
  admin = await loginAdmin();
  tech = await staff(admin, 'TECNICO');
  expectStatus(
    await admin.patch('/settings/company', {
      name: 'SAT Pruebas',
      legalName: 'SAT Pruebas S.L.',
      taxId: 'B12345674',
      address: 'C/ Mayor 1',
      postalCode: '28001',
      city: 'Madrid',
    }),
    200,
  );
});

describe('presupuestos', () => {
  it('calcula los totales en el servidor e ignora importes enviados por el cliente', async () => {
    const { client } = await repairFixture(admin);
    const q = expectStatus(
      await admin.post('/quotes', {
        clientId: client.id,
        total: 1,
        lines: [line('Mano de obra', 1.5, 35, { type: 'MANO_OBRA' }), line('SSD 1 TB', 1, 89.9, { type: 'REPUESTO', discountPct: 10 })],
      }),
      201,
    );
    expect(q.number).toMatch(/^PRE-\d{4}-\d{5}$/);
    expect(q.status).toBe('BORRADOR');
    expect([q.taxBase, q.taxTotal, q.total]).toEqual([133.41, 28.02, 161.43]);
  });

  it('el técnico puede preparar presupuestos pero no enviarlos', async () => {
    const { client, ticket } = await repairFixture(admin);
    const q = expectStatus(await tech.post('/quotes', { clientId: client.id, ticketId: ticket.id, lines: [line('Diagnóstico', 1, 30)] }), 201);
    expect((await tech.post(`/quotes/${q.id}/send`, {})).status).toBe(403);
  });

  it('enviar y aceptar desde la consulta pública actualiza la reparación y deja traza', async () => {
    const { client, ticket } = await repairFixture(admin);
    const q = expectStatus(await admin.post('/quotes', { clientId: client.id, ticketId: ticket.id, lines: [line('Cambio de pantalla', 1, 120)] }), 201);
    expectStatus(await admin.post(`/quotes/${q.id}/send`, { sendEmail: false }), 200);
    // Presupuesto directo antes del diagnóstico: la reparación pasa a «Presupuesto enviado».
    expect(expectStatus(await admin.get(`/tickets/${ticket.id}`), 200).status).toBe('PRESUPUESTO_ENVIADO');
    expect((await admin.put(`/quotes/${q.id}`, { lines: [] })).status).toBe(409);

    const creds = { number: ticket.number, code: ticket.trackingCode };
    const noAccept = await anon().post(`/api/public/track/quotes/${q.id}/decision`).send({ ...creds, decision: 'APROBADO', name: 'Titular', accept: false });
    expect(noAccept.status).toBe(400);
    expectStatus(await anon().post(`/api/public/track/quotes/${q.id}/decision`).send({ ...creds, decision: 'APROBADO', name: 'Titular', accept: true }), 200);

    const after = expectStatus(await admin.get(`/quotes/${q.id}`), 200);
    expect(after.status).toBe('APROBADO');
    const ev = after.events.find((e: { type: string }) => e.type === 'APROBADO');
    expect(ev).toBeTruthy();
    expect(ev.ip).toBeTruthy();
    expect(expectStatus(await admin.get(`/tickets/${ticket.id}`), 200).status).toBe('PRESUPUESTO_APROBADO');
    // Una decisión ya registrada no puede cambiarse
    const again = await anon().post(`/api/public/track/quotes/${q.id}/decision`).send({ ...creds, decision: 'RECHAZADO', name: 'Titular', accept: false });
    expect(again.status).toBe(409);
  });
});

describe('presupuesto propuesto desde el trabajo realizado', () => {
  it('propone la mano de obra y los materiales registrados en la reparación', async () => {
    const { client, ticket } = await repairFixture(admin, { assignedTechId: tech.id });
    expectStatus(await tech.post(`/tickets/${ticket.id}/accept`, {}), 200);
    expectStatus(await tech.post(`/tickets/${ticket.id}/materials`, { description: 'Pasta térmica', quantity: 1, unitPrice: 6 }), 201);
    expectStatus(await tech.post(`/tickets/${ticket.id}/time`, { minutes: 50, description: 'Limpieza interna' }), 201);
    const created = expectStatus(await admin.post('/quotes', { clientId: client.id, ticketId: ticket.id, fromTicket: true }), 201);
    const q = expectStatus(await admin.get(`/quotes/${created.id}`), 200);
    const lines = q.lines as { type: string; description: string; quantity: number | string; unitPrice: number | string }[];
    const labour = lines.find((l) => l.type === 'MANO_OBRA');
    expect(Number(labour?.quantity)).toBe(1); // 50 min → 1 h (fracciones de 15 min)
    const paste = lines.find((l) => l.description === 'Pasta térmica');
    expect(paste?.type).toBe('REPUESTO');
    expect(Number(paste?.unitPrice)).toBe(6);
  });
});

describe('solo ticketing', () => {
  it('no expone facturación, cobros, inventario ni agenda', async () => {
    for (const path of ['/invoices', '/inventory/products', '/inventory/suppliers', '/appointments', '/workshop/part-requests', '/reports/billing.pdf', '/reports/receivables']) {
      expect((await admin.get(path)).status, path).toBe(404);
    }
    const dashboard = expectStatus(await admin.get('/dashboard'), 200);
    expect(dashboard).not.toHaveProperty('financial');
  });
});
