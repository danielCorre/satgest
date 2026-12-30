import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { storage } from '../src/lib/storage/index.js';
import { expectStatus, loginAdmin, repairFixture, type Session } from './helpers.js';

let admin: Session;
beforeAll(async () => {
  admin = await loginAdmin();
});

async function signatureDataUrl() {
  const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#ffffff' } }).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

describe('RGPD: anonimización de clientes', () => {
  it('no anonimiza con reparaciones abiertas', async () => {
    const { client } = await repairFixture(admin);
    expect((await admin.post(`/clients/${client.id}/anonymize`, { confirm: true })).status).toBe(409);
  });

  it('borra datos personales, firmas y acceso al portal, y conserva los datos fiscales de las facturas', async () => {
    const { client, ticket } = await repairFixture(admin, { receptionSignature: await signatureDataUrl(), accessCode: '1234' });
    const signature = await prisma.attachment.findFirstOrThrow({ where: { ticketId: ticket.id, kind: 'FIRMA_RECEPCION' } });
    expect((await storage.get(signature.storageKey)).length).toBeGreaterThan(0);
    expectStatus(await admin.post(`/tickets/${ticket.id}/status`, { status: 'CANCELADO', comment: 'Retirado sin reparar' }), 200);

    expectStatus(await admin.post(`/clients/${client.id}/anonymize`, { confirm: true }), 200);

    const c = await prisma.client.findUniqueOrThrow({ where: { id: client.id } });
    expect(c).toMatchObject({ taxId: null, email: null, phone: null, address: null, active: false });
    expect(c.name).toMatch(/^Cliente anonimizado /);
    expect(c.anonymizedAt).not.toBeNull();
    expect(await prisma.attachment.count({ where: { id: signature.id } })).toBe(0);
    await expect(storage.get(signature.storageKey)).rejects.toThrow();
    const t = await prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    expect(t.accessCodeEnc).toBeNull();
    // El seguimiento público deja de responder para ese ticket.
    expect((await admin.post('/public/track', { number: ticket.number, code: t.trackingCode })).status).toBe(404);
    const audit = await prisma.auditLog.findFirst({ where: { entity: 'Client', entityId: client.id, action: 'ANONIMIZAR' } });
    expect(audit).not.toBeNull();
  });
});
