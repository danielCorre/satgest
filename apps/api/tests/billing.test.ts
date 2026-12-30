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
      verifactuEnabled: true,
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

describe('facturación', () => {
  it('emite con numeración correlativa, huella encadenada e inalterabilidad', async () => {
    const { client } = await repairFixture(admin);
    const d1 = expectStatus(await admin.post('/invoices', { clientId: client.id, lines: [line('Reparación', 1, 100)] }), 201);
    const d2 = expectStatus(await admin.post('/invoices', { clientId: client.id, lines: [line('Limpieza', 1, 20)] }), 201);
    expect(d1.number).toBeFalsy();
    const i1 = expectStatus(await admin.post(`/invoices/${d1.id}/issue`, { sendEmail: false }), 200);
    const i2 = expectStatus(await admin.post(`/invoices/${d2.id}/issue`, { sendEmail: false }), 200);
    const year = new Date().getFullYear();
    expect(i1.number).toMatch(new RegExp(`^F${year}-\\d{5}$`));
    expect(Number(i2.number.slice(-5))).toBe(Number(i1.number.slice(-5)) + 1);
    expect(i1.vfHash).toMatch(/^[0-9A-F]{64}$/);
    expect(i2.vfPrevHash).toBe(i1.vfHash);
    expect(i1.vfQrUrl).toContain('ValidarQR');
    expect([i1.taxBase, i1.taxTotal, i1.total]).toEqual([100, 21, 121]);

    expect((await admin.put(`/invoices/${i1.id}`, { lines: [] })).status).toBe(409);
    expect((await admin.del(`/invoices/${i1.id}`)).status).toBe(409);

    const xml = await admin.get(`/invoices/${i1.id}/verifactu.xml`);
    expect(xml.status).toBe(200);
    expect(xml.text).toContain(`<sum1:Huella>${i1.vfHash}</sum1:Huella>`);
  });

  it('controla los cobros: sin sobrecobro, parcial y pagada', async () => {
    const { client } = await repairFixture(admin);
    const d = expectStatus(await admin.post('/invoices', { clientId: client.id, lines: [line('Reparación', 1, 100)] }), 201);
    const inv = expectStatus(await admin.post(`/invoices/${d.id}/issue`, { sendEmail: false }), 200);
    expect((await admin.post(`/invoices/${inv.id}/payments`, { amount: 121.01, method: 'TARJETA' })).status).toBe(400);
    expectStatus(await admin.post(`/invoices/${inv.id}/payments`, { amount: 21, method: 'EFECTIVO' }), 201);
    expect(expectStatus(await admin.get(`/invoices/${inv.id}`), 200).paymentStatus).toBe('PARCIAL');
    expectStatus(await admin.post(`/invoices/${inv.id}/payments`, { amount: 100, method: 'TRANSFERENCIA' }), 201);
    expect(expectStatus(await admin.get(`/invoices/${inv.id}`), 200).paymentStatus).toBe('PAGADA');
  });

  it('la rectificativa total anula la original y su abono no cuenta como pendiente de cobro', async () => {
    const { client } = await repairFixture(admin);
    const d = expectStatus(await admin.post('/invoices', { clientId: client.id, type: 'SIMPLIFICADA', lines: [line('Servicio', 1, 40)] }), 201);
    const inv = expectStatus(await admin.post(`/invoices/${d.id}/issue`, { sendEmail: false }), 200);
    expect(inv.number).toMatch(/^T\d{4}-\d{5}$/);
    const rd = expectStatus(await admin.post(`/invoices/${inv.id}/rectify`, { reason: 'Importe erróneo' }), 201);
    const rect = expectStatus(await admin.post(`/invoices/${rd.id}/issue`, { sendEmail: false }), 200);
    expect(rect.number).toMatch(/^R\d{4}-\d{5}$/);
    expect(rect.total).toBe(-48.4);
    expect(rect.vfInvoiceTypeCode).toBe('R5');
    expect(expectStatus(await admin.get(`/invoices/${inv.id}`), 200).status).toBe('ANULADA');

    const list = expectStatus(await admin.get(`/invoices?clientId=${client.id}`), 200);
    expect(list.sums.pending).toBe(0);
    const c = expectStatus(await admin.get(`/clients/${client.id}`), 200);
    expect(JSON.stringify(c)).not.toContain('-48.4');
  });

  it('no permite facturar a un cliente sin NIF con factura completa', async () => {
    const c = expectStatus(await admin.post('/clients', { name: 'Sin NIF', privacyAccepted: true }), 201);
    const d = expectStatus(await admin.post('/invoices', { clientId: c.id, lines: [line('Servicio', 1, 10)] }), 201);
    const r = await admin.post(`/invoices/${d.id}/issue`, { sendEmail: false });
    expect(r.status).toBe(400);
  });
});
