/**
 * Instalación inicial interrumpida: se creó la cuenta y el perfil de administración, pero no la
 * configuración (se cerró la página, se cortó la conexión…). La misma persona debe poder
 * completarla y nadie más debe poder apropiarse de ella.
 */
import { createUserWithEmailAndPassword } from 'firebase/auth';
import { doc, writeBatch } from 'firebase/firestore';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createBackend, type Backend } from '../src/backend';

const PROJECT = 'demo-satgest';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099';
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8085';
const [fsHost, fsPort] = FS_HOST.split(':');
const PASSWORD = 'Prueba12345';

let seq = 0;
const sessions: Backend[] = [];
function session(): Backend {
  const b = createBackend({
    firebase: { apiKey: 'demo-key', authDomain: 'localhost', projectId: PROJECT, appId: 'demo' },
    appUrl: 'http://localhost:5173',
    emulator: { auth: AUTH_HOST, firestoreHost: fsHost!, firestorePort: Number(fsPort) },
    name: `r${++seq}-${Date.now()}`,
  });
  sessions.push(b);
  return b;
}
type Any = any; // respuestas JSON de las rutas
const get = (b: Backend, path: string) => b.request('GET', path) as Promise<Any>;
const post = (b: Backend, path: string, body: unknown = {}) => b.request('POST', path, body) as Promise<Any>;
const fails = async (p: Promise<unknown>, status: number) => {
  await expect(p).rejects.toMatchObject({ status });
};

beforeAll(async () => {
  const h = { Authorization: 'Bearer owner' };
  await fetch(`http://${FS_HOST}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE', headers: h });
  await fetch(`http://${AUTH_HOST}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE', headers: h });
});

afterAll(async () => {
  for (const s of sessions) await s.dispose().catch(() => undefined);
});

it('completa una instalación interrumpida con el mismo correo y contraseña', async () => {
  // Primera parte de la instalación (cuenta + reserva + perfil), sin la configuración.
  const first = session();
  const { user } = await createUserWithEmailAndPassword(first.ctx.auth, 'admin@example.com', PASSWORD);
  const now = new Date().toISOString();
  const b = writeBatch(first.ctx.db);
  b.set(doc(first.ctx.db, 'meta', 'setup'), { adminUid: user.uid, createdAt: now });
  b.set(doc(first.ctx.db, 'users', user.uid), {
    email: 'admin@example.com',
    name: 'Administración',
    phone: null,
    role: 'ADMIN',
    active: true,
    branchId: null,
    departmentId: null,
    clientId: null,
    color: '#ea580c',
    lastLoginAt: now,
    mustChangePassword: false,
    revokedAt: null,
    timer: null,
    createdAt: now,
    updatedAt: now,
  });
  await b.commit();
  await first.dispose();

  // La web sigue mostrando la instalación.
  expect((await get(session(), '/setup/status')).needsSetup).toBe(true);

  // Otra persona no puede apropiarse de ella, ni con el mismo correo y otra contraseña.
  await fails(post(session(), '/setup', { companyName: 'Otro', name: 'Intrusa', email: 'otra@example.com', password: PASSWORD }), 403);
  await fails(post(session(), '/setup', { companyName: 'Otro', name: 'Intrusa', email: 'admin@example.com', password: 'Distinta12345' }), 409);

  // La misma persona la completa repitiéndola.
  const again = session();
  const r = await post(again, '/setup', { companyName: 'Taller de pruebas', name: 'Administración', email: 'admin@example.com', password: PASSWORD });
  expect(r.user.role).toBe('ADMIN');
  expect((await get(session(), '/setup/status')).needsSetup).toBe(false);
  expect((await get(again, '/settings/company')).name).toBe('Taller de pruebas');
});
