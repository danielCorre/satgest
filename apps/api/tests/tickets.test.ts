import { beforeAll, describe, expect, it } from 'vitest';
import { purgeAccessCodes } from '../src/jobs/scheduler.js';
import { prisma } from '../src/lib/prisma.js';
import { anon, expectStatus, loginAdmin, repairFixture, staff, type Session } from './helpers.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let admin: Session;
let tech: Session & { id: string };
let otherTech: Session & { id: string };
beforeAll(async () => {
  admin = await loginAdmin();
  tech = await staff(admin, 'TECNICO');
  otherTech = await staff(admin, 'TECNICO');
});

describe('alta de reparaciones', () => {
  it('numera de forma correlativa con el formato SAT-AAAA-NNNNN', async () => {
    const a = (await repairFixture(admin)).ticket;
    const b = (await repairFixture(admin)).ticket;
    const year = new Date().getFullYear();
    expect(a.number).toMatch(new RegExp(`^SAT-${year}-\\d{5}$`));
    expect(Number(b.number.slice(-5))).toBe(Number(a.number.slice(-5)) + 1);
    expect(a.status).toBe('PENDIENTE_DIAGNOSTICO');
    expect(a.trackingCode).toMatch(/^[A-Z0-9]{6,}$/);
  });

  it('registra el alta en el historial de estados con el usuario', async () => {
    const { ticket } = await repairFixture(admin);
    const t = expectStatus(await admin.get(`/tickets/${ticket.id}`), 200);
    expect(t.statusHistory.length).toBeGreaterThanOrEqual(2);
    expect(t.statusHistory.every((h: { createdAt: string }) => h.createdAt)).toBe(true);
    expect(t.statusHistory.some((h: { user: { id: string } | null }) => h.user?.id === admin.user.id)).toBe(true);
  });

  it('valida en el servidor los campos obligatorios', async () => {
    const r = await admin.post('/tickets', { problemDescription: '' });
    expect(r.status).toBe(400);
    expect(r.body.error.details.fields).toHaveProperty('clientId');
  });
});

describe('código de acceso al equipo (dato especialmente sensible)', () => {
  it('se guarda cifrado y solo lo ve el técnico asignado, con auditoría', async () => {
    const { ticket } = await repairFixture(admin, { accessCode: '4821', accessCodeType: 'PIN' });
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(row.accessCodeEnc).toBeTruthy();
    expect(row.accessCodeEnc).not.toContain('4821');
    expect(JSON.stringify(ticket)).not.toContain('4821');

    expect((await tech.get(`/tickets/${ticket.id}/access-code`)).status).toBe(403);
    expectStatus(await tech.post(`/tickets/${ticket.id}/accept`, {}), 200);
    expect((await otherTech.get(`/tickets/${ticket.id}/access-code`)).status).toBe(403);
    const r = await tech.get(`/tickets/${ticket.id}/access-code`);
    expect(r.status).toBe(200);
    expect(r.body.code).toBe('4821');
    expect(r.headers['cache-control']).toContain('no-store');

    const log = expectStatus(await admin.get(`/audit?action=VER_CODIGO_ACCESO&entity=Ticket`), 200);
    expect(log.items.some((e: { entityId: string; userId: string; ip: string }) => e.entityId === ticket.id && e.userId === tech.id && e.ip)).toBe(true);
  });

  it('se elimina automáticamente al cumplir el plazo de conservación tras la entrega', async () => {
    const { ticket } = await repairFixture(admin, { accessCode: 'patron-L', accessCodeType: 'PATRON' });
    expectStatus(await admin.post(`/tickets/${ticket.id}/status`, { status: 'CANCELADO', comment: 'El cliente lo retira sin reparar' }), 200);
    expectStatus(await admin.post(`/tickets/${ticket.id}/deliver`, { deliveredToName: 'Titular', signature: PNG }), 200);
    await prisma.ticket.update({ where: { id: ticket.id }, data: { closedAt: new Date(Date.now() - 400 * 86_400_000) } });
    await purgeAccessCodes();
    const row = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(row.accessCodeEnc).toBeNull();
    expect(row.accessCodeRemovedAt).not.toBeNull();
  });
});

describe('máquina de estados', () => {
  it('impide saltos no permitidos y exige motivo donde corresponde', async () => {
    const { ticket } = await repairFixture(admin);
    expect((await admin.post(`/tickets/${ticket.id}/status`, { status: 'ENTREGADO' })).status).toBe(403);
    expect((await admin.post(`/tickets/${ticket.id}/status`, { status: 'REPARADO' })).status).toBe(403);
    expect((await admin.post(`/tickets/${ticket.id}/status`, { status: 'CANCELADO' })).status).toBe(409);
  });

  it('recorre el flujo completo con control de calidad y entrega firmada', async () => {
    const { ticket } = await repairFixture(admin);
    const id = ticket.id;
    expectStatus(await tech.post(`/tickets/${id}/accept`, {}), 200);
    expect((await otherTech.post(`/tickets/${id}/status`, { status: 'EN_REPARACION' })).status).toBe(403);
    for (const status of ['EN_REPARACION', 'EN_PRUEBAS', 'REPARADO']) expectStatus(await tech.post(`/tickets/${id}/status`, { status }), 200);
    // El técnico no puede saltarse el control de calidad
    expect((await tech.post(`/tickets/${id}/status`, { status: 'PENDIENTE_RECOGIDA' })).status).toBe(403);
    expectStatus(await admin.post(`/tickets/${id}/qc`, { approved: true, notes: 'Verificado' }), 200);
    // La entrega solo se registra mediante el proceso de entrega
    expect((await admin.post(`/tickets/${id}/status`, { status: 'ENTREGADO' })).status).toBe(403);
    const d = expectStatus(await admin.post(`/tickets/${id}/deliver`, { deliveredToName: 'Titular', deliveredToDocument: '12345678Z', signature: PNG, createWarranty: true }), 200);
    expect(d.ticket.status).toBe('ENTREGADO');
    expect(d.ticket.outcome).toBe('REPARADO');

    const t = expectStatus(await admin.get(`/tickets/${id}`), 200);
    expect(t.warranty).not.toBeNull();
    expect(t.statusHistory.map((h: { toStatus: string }) => h.toStatus)).toEqual(
      expect.arrayContaining(['EN_DIAGNOSTICO', 'EN_REPARACION', 'EN_PRUEBAS', 'REPARADO', 'PENDIENTE_RECOGIDA', 'ENTREGADO']),
    );
    const pdf = await admin.get(`/tickets/${id}/delivery.pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
  });
});

describe('consulta pública con número y código', () => {
  it('muestra el estado sin datos internos y rechaza códigos erróneos', async () => {
    const { ticket } = await repairFixture(admin, { internalNotes: 'NOTA-INTERNA-SECRETA', accessCode: '9999', accessCodeType: 'PIN' });
    const bad = await anon().post('/api/public/track').send({ number: ticket.number, code: 'ZZZZZZZZ' });
    expect(bad.status).toBe(404);
    const ok = await anon().post('/api/public/track').send({ number: ticket.number, code: ticket.trackingCode });
    expect(ok.status).toBe(200);
    const text = JSON.stringify(ok.body);
    expect(text).not.toContain('NOTA-INTERNA-SECRETA');
    expect(text).not.toContain('9999');
    expect(text).not.toMatch(/accessCodeEnc|internalNotes/);
  });
});
