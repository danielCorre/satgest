import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { anon, expectStatus, loginAdmin, staff, uid, type Session } from './helpers.js';

let admin: Session;
let tech: Session & { id: string };
beforeAll(async () => {
  admin = await loginAdmin();
  tech = await staff(admin, 'TECNICO');
});

const categoryId = async () => (expectStatus(await admin.get('/settings/device-categories'), 200) as { id: string }[])[0]!.id;

const submission = async (extra: Record<string, unknown> = {}) => ({
  name: 'Lucía Ramos',
  phone: '611 222 333',
  email: `lucia.${uid()}@example.com`,
  categoryId: await categoryId(),
  brand: 'HP',
  model: 'Pavilion 15',
  problemDescription: 'La pantalla parpadea y se apaga al rato',
  acceptPrivacy: true,
  ...extra,
});

describe('entrada pública de tickets', () => {
  it('cualquier operario crea un enlace y el envío del formulario crea el ticket', async () => {
    const link = expectStatus(await tech.post('/intake-links', { name: 'Mostrador planta baja', assignedTechId: tech.id }), 201);
    expect(link.url).toMatch(/\/entrada\/[\w-]{20,}$/);
    const token = link.token as string;

    const form = expectStatus(await anon().get(`/api/public/intake/${token}`), 200);
    expect(form.name).toBe('Mostrador planta baja');
    expect(form.categories.length).toBeGreaterThan(0);
    expect(JSON.stringify(form)).not.toMatch(/createdById|assignedTechId/);

    const sent = expectStatus(await anon().post(`/api/public/intake/${token}`).send(await submission()), 201);
    expect(sent.number).toMatch(/^SAT-\d{4}-\d{5}$/);
    expect(sent.trackingCode).toMatch(/^[A-Z0-9]{8}$/);

    // Aparece en la aplicación, con su origen, asignado al técnico del enlace y con aviso interno.
    const list = expectStatus(await admin.get(`/tickets?intakeLinkId=${link.id}`), 200);
    expect(list.items.map((t: { number: string }) => t.number)).toEqual([sent.number]);
    const ticket = list.items[0];
    expect(ticket.intakeLink.name).toBe('Mostrador planta baja');
    expect(ticket.assignedTech.id).toBe(tech.id);
    expect(ticket.status).toBe('RECIBIDO');
    const adminUser = await prisma.user.findFirstOrThrow({ where: { role: 'ADMIN' } });
    expect(await prisma.notification.count({ where: { userId: adminUser.id, link: `/tickets/${ticket.id}` } })).toBe(1);
    // El remitente puede seguirlo con el número y el código.
    expectStatus(await anon().post('/api/public/track').send({ number: sent.number, code: sent.trackingCode }), 200);
    // Queda el correo de confirmación preparado para el cliente.
    expect(await prisma.outboundMessage.count({ where: { event: 'SOLICITUD_RECIBIDA', clientId: ticket.client.id } })).toBe(1);
  });

  it('no reutiliza la ficha de otro cliente si solo coincide el correo', async () => {
    const link = expectStatus(await admin.post('/intake-links', { name: `Web ${uid()}` }), 201);
    const first = await submission();
    const a = expectStatus(await anon().post(`/api/public/intake/${link.token}`).send(first), 201);
    const b = expectStatus(await anon().post(`/api/public/intake/${link.token}`).send({ ...first, phone: '699 000 111' }), 201);
    const c = expectStatus(await anon().post(`/api/public/intake/${link.token}`).send({ ...first, phone: '+34 611-222-333' }), 201);
    const clientOf = async (n: string) => (await prisma.ticket.findUniqueOrThrow({ where: { number: n } })).clientId;
    expect(await clientOf(b.number)).not.toBe(await clientOf(a.number));
    expect(await clientOf(c.number)).not.toBe(await clientOf(b.number));
    // Mismo correo y mismo teléfono (con otro formato): se reutiliza la ficha.
    const d = expectStatus(await anon().post(`/api/public/intake/${link.token}`).send({ ...first, phone: '611222333' }), 201);
    expect(await clientOf(d.number)).toBe(await clientOf(a.number));
  });

  it('valida el formulario, exige el consentimiento y descarta el campo trampa', async () => {
    const link = expectStatus(await admin.post('/intake-links', { name: `Web ${uid()}` }), 201);
    const url = `/api/public/intake/${link.token}`;
    const noConsent = await anon().post(url).send(await submission({ acceptPrivacy: false }));
    expect(noConsent.status).toBe(400);
    const short = await anon().post(url).send(await submission({ problemDescription: 'mal' }));
    expect(short.status).toBe(400);
    expect(short.body.error.details.fields.problemDescription).toBeTruthy();
    const bot = await anon().post(url).send(await submission({ website: 'http://spam.example' }));
    expect(bot.status).toBe(400);
    expect(await prisma.ticket.count({ where: { intakeLinkId: link.id } })).toBe(0);
  });

  it('un enlace desactivado, caducado o regenerado deja de aceptar envíos', async () => {
    const link = expectStatus(await admin.post('/intake-links', { name: `Web ${uid()}` }), 201);
    expectStatus(await admin.patch(`/intake-links/${link.id}`, { active: false }), 200);
    expect((await anon().get(`/api/public/intake/${link.token}`)).status).toBe(404);
    expect((await anon().post(`/api/public/intake/${link.token}`).send(await submission())).status).toBe(404);

    expectStatus(await admin.patch(`/intake-links/${link.id}`, { active: true, expiresAt: new Date(Date.now() - 60_000).toISOString() }), 200);
    expect((await anon().get(`/api/public/intake/${link.token}`)).status).toBe(404);

    expectStatus(await admin.patch(`/intake-links/${link.id}`, { expiresAt: null }), 200);
    const renewed = expectStatus(await admin.post(`/intake-links/${link.id}/regenerate`, {}), 200);
    expect(renewed.token).not.toBe(link.token);
    expect((await anon().get(`/api/public/intake/${link.token}`)).status).toBe(404);
    expect((await anon().get(`/api/public/intake/${renewed.token}`)).status).toBe(200);
  });

  it('solo el personal gestiona los enlaces', async () => {
    expect((await anon().get('/api/intake-links')).status).toBe(401);
    const qr = await admin.get(`/intake-links/${(expectStatus(await admin.post('/intake-links', { name: 'QR' }), 201)).id}/qr.svg`);
    expect(qr.status).toBe(200);
  });
});
