import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { env } from '../src/config/env.js';
import { app } from './helpers.js';
import { ADMIN } from './test-env.js';

const allowed = new URL(env.APP_URL).origin;

describe('web publicada en otro dominio (GitHub Pages)', () => {
  it('responde al preflight CORS solo para los orígenes autorizados', async () => {
    const ok = await request(app).options('/api/auth/login').set('Origin', allowed).set('Access-Control-Request-Method', 'POST');
    expect(ok.status).toBe(204);
    expect(ok.headers['access-control-allow-origin']).toBe(allowed);
    expect(ok.headers['access-control-allow-headers']).toMatch(/Authorization/);
    const evil = await request(app).get('/api/public/company').set('Origin', 'https://malicioso.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('inicia sesión en modo token y usa la cabecera Authorization sin cookie ni CSRF', async () => {
    const login = await request(app)
      .post('/api/auth/login')
      .set('Origin', allowed)
      .set('X-Auth-Mode', 'token')
      .send(ADMIN);
    expect(login.status).toBe(200);
    expect(login.headers['set-cookie']).toBeUndefined();
    const token = login.body.token as string;
    expect(token.length).toBeGreaterThan(30);

    const auth = { Authorization: `Bearer ${token}` };
    const me = await request(app).get('/api/auth/me').set(auth);
    expect(me.status).toBe(200);
    // Sin cabecera CSRF: no hace falta, la sesión no viaja de forma automática.
    const created = await request(app).post('/api/intake-links').set(auth).send({ name: 'Desde Pages' });
    expect(created.status).toBe(201);
    expect(created.headers['content-disposition']).toBeUndefined();

    await request(app).post('/api/auth/logout').set(auth).expect(200);
    expect((await request(app).get('/api/auth/me').set(auth)).status).toBe(401);
  });

  it('un token inventado no da acceso', async () => {
    const r = await request(app).get('/api/auth/me').set('Authorization', 'Bearer abcdefghijklmnopqrstuvwxyz0123456789');
    expect(r.status).toBe(401);
  });
});
