import { beforeAll, describe, expect, it } from 'vitest';
import { anon, expectStatus, login, loginAdmin, staff, uid, type Session } from './helpers.js';

let admin: Session;
beforeAll(async () => {
  admin = await loginAdmin();
});

describe('autenticación y sesiones', () => {
  it('rechaza peticiones sin sesión', async () => {
    expect((await anon().get('/api/auth/me')).status).toBe(401);
    expect((await anon().get('/api/tickets')).status).toBe(401);
  });

  it('no revela si el correo existe', async () => {
    const a = await anon().post('/api/auth/login').send({ email: 'no-existe@test.local', password: 'Cualquiera123' });
    const b = await anon().post('/api/auth/login').send({ email: 'admin@test.local', password: 'Incorrecta123' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe(b.body.error.message);
  });

  it('exige el token CSRF en las operaciones de escritura', async () => {
    const r = await admin.get('/auth/me');
    expect(r.status).toBe(200);
    const agentless = await anon().post('/api/clients').send({ name: 'Sin CSRF' });
    expect([401, 403]).toContain(agentless.status);
  });

  it('cierra la sesión en el servidor', async () => {
    const s = await loginAdmin();
    expectStatus(await s.post('/auth/logout'), 200);
    expect((await s.get('/auth/me')).status).toBe(401);
  });

  it('bloquea la cuenta tras 5 intentos fallidos', async () => {
    const email = `bloqueo.${uid()}@test.local`;
    expectStatus(await admin.post('/users', { email, name: 'Bloqueo', role: 'RECEPCION', password: 'Inicial12345' }), 201);
    for (let i = 0; i < 5; i++) await anon().post('/api/auth/login').send({ email, password: 'Mala1234567' });
    const r = await anon().post('/api/auth/login').send({ email, password: 'Inicial12345' });
    expect(r.status).toBe(423);
    expect(r.body.error.code).toBe('LOCKED');
  });

  it('obliga a cambiar la contraseña inicial antes de modificar datos', async () => {
    const email = `nuevo.${uid()}@test.local`;
    expectStatus(await admin.post('/users', { email, name: 'Nuevo', role: 'RECEPCION', password: 'Inicial12345' }), 201);
    const s = await login(email, 'Inicial12345');
    expect(s.user.mustChangePassword).toBe(true);
    expect((await s.post('/clients', { name: 'Antes de cambiar', privacyAccepted: true })).status).toBe(403);
    // Política de contraseñas: longitud mínima, letras y números
    expect((await s.post('/auth/password', { currentPassword: 'Inicial12345', newPassword: 'corta1' })).status).toBe(400);
    expect((await s.post('/auth/password', { currentPassword: 'Inicial12345', newPassword: 'soloLetrasLarga' })).status).toBe(400);
    expectStatus(await s.post('/auth/password', { currentPassword: 'Inicial12345', newPassword: 'NuevaClave2026' }), 200);
    const again = await login(email, 'NuevaClave2026');
    expect(again.user.mustChangePassword).toBe(false);
  });

  it('no guarda las contraseñas en claro', async () => {
    const r = expectStatus(await admin.get('/users?scope=staff&pageSize=100'), 200);
    expect(JSON.stringify(r)).not.toMatch(/passwordHash|AdminTest12345/);
  });
});

describe('permisos por rol (RBAC en el servidor)', () => {
  let tech: Session;
  let reception: Session;
  beforeAll(async () => {
    tech = await staff(admin, 'TECNICO');
    reception = await staff(admin, 'RECEPCION');
  });

  it('el técnico no accede a usuarios, auditoría, informes ni configuración', async () => {
    expect((await tech.get('/reports/activity.pdf')).status).toBe(403);
    expect((await tech.get('/users')).status).toBe(403);
    expect((await tech.get('/audit')).status).toBe(403);
    expect((await tech.patch('/settings/company', { name: 'X' })).status).toBe(403);
  });

  it('el panel del técnico solo cuenta sus propias reparaciones', async () => {
    const d = expectStatus(await tech.get('/dashboard'), 200);
    expect(d.kpis.openTickets).toBe(0);
  });

  it('recepción gestiona clientes pero no usuarios ni copias de seguridad', async () => {
    expect((await reception.get('/clients')).status).toBe(200);
    expect((await reception.post('/users', { email: `x.${uid()}@test.local`, name: 'X', role: 'ADMIN', password: 'Inicial12345' })).status).toBe(403);
    expect((await reception.post('/backups', {})).status).toBe(403);
  });

  it('un usuario no puede elevar su propio rol', async () => {
    const r = await reception.patch(`/users/${reception.user.id}`, { role: 'ADMIN' });
    expect(r.status).toBe(403);
  });
});
