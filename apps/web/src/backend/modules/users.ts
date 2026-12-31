import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth, sendPasswordResetEmail, signOut } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx, Profile } from '../core/context';
import { nowIso, plain, randomToken, ref } from '../core/db';
import { badRequest, conflict, fromFirebase, notFound } from '../core/errors';
import { matches, optStr, paged, paginationSchema, parse, sortBy } from '../core/http';
import { ROLE_LABELS, STAFF_ROLES, isTechnician } from '../core/permissions';
import { Router } from '../core/router';
import { batched } from '../core/tx';
import { audit, diff, getCatalog, getUsers, invalidate } from './shared';

export const passwordSchema = z
  .string()
  .min(10, 'La contraseña debe tener al menos 10 caracteres')
  .max(200)
  .refine((v) => /[a-zA-Z]/.test(v) && /\d/.test(v), 'La contraseña debe combinar letras y números');

/** Marca de tiempo (segundos) a partir de la cual las sesiones abiertas dejan de ser válidas. */
export const revokeNow = () => Math.floor(Date.now() / 1000) + 1;

/**
 * Crea la cuenta de acceso en Firebase Authentication sin cerrar la sesión de quien la crea
 * (se usa una instancia secundaria de Firebase que se descarta a continuación).
 */
export async function createAuthUser(ctx: Ctx, email: string, password?: string): Promise<string> {
  const app = initializeApp(ctx.options, `alta-${randomToken(6)}`);
  try {
    const auth = getAuth(app);
    if (ctx.emulator) connectAuthEmulator(auth, `http://${ctx.emulator.auth}`, { disableWarnings: true });
    const cred = await createUserWithEmailAndPassword(auth, email, password ?? `${randomToken(24)}a1`);
    await signOut(auth);
    return cred.user.uid;
  } catch (e) {
    throw fromFirebase(e);
  } finally {
    await deleteApp(app).catch(() => undefined);
  }
}

/** Correo de Firebase para elegir contraseña (alta de una cuenta o restablecimiento). */
export async function sendAccessEmail(ctx: Ctx, email: string) {
  ctx.auth.languageCode = 'es';
  try {
    await sendPasswordResetEmail(ctx.auth, email, { url: `${ctx.appUrl}/login`, handleCodeInApp: false });
  } catch (e) {
    throw fromFirebase(e);
  }
}

const staffRole = z.enum(['ADMIN', 'RECEPCION', 'TECNICO', 'RESPONSABLE_TECNICO']);
const userInput = z.object({
  email: z.string().trim().toLowerCase().email('Correo no válido').max(200),
  name: z.string().trim().min(2, 'Nombre obligatorio').max(120),
  phone: optStr(30),
  role: staffRole,
  branchId: optStr(40),
  departmentId: optStr(40),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
});

async function allUsers(ctx: Ctx) {
  const snap = await getDocs(collection(ctx.db, 'users'));
  return snap.docs.map((d) => plain({ ...(d.data() as Profile & { mustChangePassword?: boolean }), id: d.id }));
}

async function publicUser(ctx: Ctx, u: Profile & { mustChangePassword?: boolean }) {
  const catalog = await getCatalog(ctx);
  const b = catalog.branches.find((x) => x.id === u.branchId);
  const d = catalog.departments.find((x) => x.id === u.departmentId);
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    phone: u.phone,
    role: u.role,
    roleLabel: ROLE_LABELS[u.role],
    active: u.active,
    branchId: u.branchId,
    departmentId: u.departmentId,
    clientId: u.clientId ?? null,
    color: u.color,
    lastLoginAt: u.lastLoginAt,
    lockedUntil: null,
    mustChangePassword: !!u.mustChangePassword,
    createdAt: u.createdAt,
    branch: b ? { id: b.id, name: b.name } : null,
    department: d ? { id: d.id, name: d.name } : null,
    client: null,
  };
}

export function registerUsers(r: Router) {
  /** Técnicos activos (para asignaciones y filtros). */
  r.get('/users/technicians', { access: 'staff' }, async ({ ctx }) =>
    sortBy((await getUsers(ctx)).filter((u) => u.active && isTechnician(u.role)), (u) => u.name.toLowerCase()).map((u) => ({
      id: u.id,
      name: u.name,
      role: u.role,
      color: u.color,
      branchId: u.branchId,
      departmentId: u.departmentId,
    })),
  );

  r.get('/users/staff', { access: 'staff' }, async ({ ctx }) =>
    sortBy((await getUsers(ctx)).filter((u) => u.active), (u) => u.name.toLowerCase()).map((u) => ({ id: u.id, name: u.name, role: u.role, color: u.color })),
  );

  r.get('/users', { perms: ['users.manage'] }, async ({ ctx, query: qs }) => {
    const q = parse(
      paginationSchema.extend({
        role: z.enum(['ADMIN', 'RECEPCION', 'TECNICO', 'RESPONSABLE_TECNICO', 'CLIENTE']).optional(),
        active: z.enum(['true', 'false']).optional(),
        scope: z.enum(['staff', 'clients']).default('staff'),
      }),
      qs,
    );
    let rows = (await allUsers(ctx)).filter((u) => (q.role ? u.role === q.role : q.scope === 'staff' ? STAFF_ROLES.includes(u.role) : u.role === 'CLIENTE' && !!u.clientId));
    if (q.active) rows = rows.filter((u) => u.active === (q.active === 'true'));
    if (q.q) rows = rows.filter((u) => matches(q.q!, u.name, u.email));
    const page = paged(sortBy(rows, (u) => u.name.toLowerCase()), q);
    return { ...page, items: await Promise.all(page.items.map((u) => publicUser(ctx, u))) };
  });

  r.post('/users', { perms: ['users.manage'] }, async ({ ctx, body }) => {
    const { password, ...data } = parse(userInput.extend({ password: passwordSchema }), body);
    const uid = await createAuthUser(ctx, data.email, password);
    const now = nowIso();
    const profile = {
      email: data.email,
      name: data.name,
      phone: data.phone ?? null,
      role: data.role,
      active: true,
      branchId: data.branchId ?? null,
      departmentId: data.departmentId ?? null,
      clientId: null,
      color: data.color ?? null,
      lastLoginAt: null,
      mustChangePassword: true,
      revokedAt: null,
      timer: null,
      createdAt: now,
      updatedAt: now,
    };
    await batched(ctx, (w) => w.set(ref(ctx, 'users', uid), profile));
    invalidate(ctx, 'users');
    await audit(ctx, { action: 'CREAR', entity: 'User', entityId: uid, summary: `${data.name} (${ROLE_LABELS[data.role]})` });
    return publicUser(ctx, { ...profile, id: uid } as Profile);
  });

  r.get('/users/:id', { perms: ['users.manage'] }, async ({ ctx, params }) => {
    const s = await getDoc(doc(ctx.db, 'users', params.id!));
    if (!s.exists()) throw notFound('Usuario');
    return { ...(await publicUser(ctx, plain({ ...(s.data() as Profile), id: s.id }))), sessions: [] };
  });

  r.patch('/users/:id', { perms: ['users.manage'] }, async ({ ctx, user, params, body }) => {
    const id = params.id!;
    const data = parse(userInput.partial().extend({ active: z.boolean().optional() }), body);
    const s = await getDoc(doc(ctx.db, 'users', id));
    if (!s.exists()) throw notFound('Usuario');
    const before = plain({ ...(s.data() as Profile), id });
    if (data.email && data.email !== before.email) throw badRequest('El correo de acceso no puede cambiarse. Cree un usuario nuevo con el correo correcto y desactive este.');
    if (before.role === 'CLIENTE' && data.role) throw badRequest('Los usuarios del portal no pueden cambiar de rol');
    if (before.role === 'ADMIN' && ((data.role && data.role !== 'ADMIN') || data.active === false)) {
      const admins = (await allUsers(ctx)).filter((u) => u.role === 'ADMIN' && u.active && u.id !== id).length;
      if (!admins) throw conflict('Debe existir al menos un administrador activo');
    }
    if (id === user.id && data.active === false) throw badRequest('No puede desactivar su propio usuario');
    const { email: _e, ...fields } = data;
    const update: Record<string, unknown> = { ...Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined)), updatedAt: nowIso() };
    if (data.active === false || (data.role && data.role !== before.role)) update.revokedAt = revokeNow();
    await batched(ctx, (w) => w.update(ref(ctx, 'users', id), update));
    invalidate(ctx, 'users');
    await audit(ctx, { action: 'MODIFICAR', entity: 'User', entityId: id, summary: before.name, changes: diff(before as never, fields as never) });
    return publicUser(ctx, { ...before, ...update } as Profile);
  });

  /** Envía al usuario el correo de Firebase para elegir una contraseña nueva. */
  r.post('/users/:id/reset-password', { perms: ['users.manage'] }, async ({ ctx, params }) => {
    const s = await getDoc(doc(ctx.db, 'users', params.id!));
    if (!s.exists()) throw notFound('Usuario');
    await sendAccessEmail(ctx, s.data().email as string);
    await audit(ctx, { action: 'RESTABLECER_CONTRASENA', entity: 'User', entityId: params.id, summary: 'Correo de restablecimiento enviado' });
    return { ok: true, emailSent: true };
  });

  /** Cierra las sesiones abiertas del usuario en todos sus dispositivos. */
  r.delete('/users/:id/sessions', { perms: ['users.manage'] }, async ({ ctx, user, params }) => {
    if (params.id === user.id) throw badRequest('Para cerrar su propia sesión use «Cerrar sesión»');
    await batched(ctx, (w) => w.update(ref(ctx, 'users', params.id!), { revokedAt: revokeNow(), updatedAt: nowIso() }));
    await audit(ctx, { action: 'CERRAR_SESIONES', entity: 'User', entityId: params.id });
    return { ok: true, revoked: 1 };
  });
}

export async function findUserByEmail(ctx: Ctx, email: string) {
  const s = await getDocs(query(collection(ctx.db, 'users'), where('email', '==', email)));
  return s.docs[0] ? plain({ ...(s.docs[0].data() as Profile), id: s.docs[0].id }) : null;
}
