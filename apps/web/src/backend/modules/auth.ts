import { confirmPasswordReset, createUserWithEmailAndPassword, EmailAuthProvider, reauthenticateWithCredential, sendPasswordResetEmail, signInWithEmailAndPassword, signOut, updatePassword, verifyPasswordResetCode } from 'firebase/auth';
import { doc, getDoc, writeBatch } from 'firebase/firestore';
import { z } from 'zod';
import type { Ctx, Profile } from '../core/context';
import { nowIso, plain, ref } from '../core/db';
import { CATEGORIES, COMPANY_DEFAULTS, DEPARTMENTS, TAX_RATES } from '../core/defaults';
import { ApiError, badRequest, conflict, forbidden, fromFirebase, unauthorized } from '../core/errors';
import { parse, reqStr } from '../core/http';
import { ROLE_LABELS, ROLE_PERMISSIONS } from '../core/permissions';
import { Router } from '../core/router';
import { batched } from '../core/tx';
import { audit, invalidate } from './shared';
import { writePublicCompany } from './settings';
import { passwordSchema, revokeNow } from './users';

export function serializeUser(u: Profile & { mustChangePassword?: boolean; privacyAcceptedAt?: string | null }) {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    phone: u.phone,
    role: u.role,
    roleLabel: ROLE_LABELS[u.role],
    branchId: u.branchId,
    departmentId: u.departmentId,
    clientId: u.clientId,
    mustChangePassword: !!u.mustChangePassword,
    privacyAccepted: u.role !== 'CLIENTE' || !!u.privacyAcceptedAt,
    permissions: ROLE_PERMISSIONS[u.role],
  };
}

/** Sesión del navegador: la gestiona el backend local (ver backend/index.ts). */
export interface SessionApi {
  /** Carga el perfil del usuario con sesión de Firebase y lo deja en ctx.user (o lanza 401/403). */
  loadProfile(): Promise<Profile>;
  /** Detiene las escuchas en vivo y borra la caché al cerrar sesión. */
  reset(): void;
}

export function registerAuth(r: Router, session: SessionApi) {
  r.post('/auth/login', { access: 'public' }, async ({ ctx, body }) => {
    const { email, password } = parse(z.object({ email: z.string().trim().toLowerCase().email('Correo no válido'), password: z.string().min(1, 'Indique la contraseña').max(200) }), body);
    session.reset();
    try {
      await signInWithEmailAndPassword(ctx.auth, email, password);
    } catch (e) {
      throw fromFirebase(e);
    }
    const user = await session.loadProfile();
    await batched(ctx, (w) => w.update(ref(ctx, 'users', user.id), { lastLoginAt: nowIso() })).catch(() => undefined);
    await audit(ctx, { action: 'LOGIN', entity: 'User', entityId: user.id, summary: 'Inicio de sesión' });
    return { user: serializeUser(user), csrfToken: '' };
  });

  r.post('/auth/logout', { access: 'public' }, async ({ ctx }) => {
    if (ctx.user) await audit(ctx, { action: 'LOGOUT', entity: 'User', entityId: ctx.user.id, summary: 'Cierre de sesión' });
    session.reset();
    await signOut(ctx.auth);
  });

  r.get('/auth/me', { access: 'public' }, async ({ ctx }) => {
    await ctx.auth.authStateReady();
    if (!ctx.auth.currentUser) throw unauthorized();
    const user = ctx.user ?? (await session.loadProfile());
    return { user: serializeUser(user), csrfToken: '' };
  });

  r.post('/auth/password', { access: 'auth' }, async ({ ctx, user, body }) => {
    const data = parse(z.object({ currentPassword: z.string().max(200), newPassword: passwordSchema }), body);
    if (data.currentPassword === data.newPassword) throw badRequest('La nueva contraseña debe ser distinta de la actual');
    const fbUser = ctx.auth.currentUser;
    if (!fbUser?.email) throw unauthorized();
    try {
      await reauthenticateWithCredential(fbUser, EmailAuthProvider.credential(fbUser.email, data.currentPassword));
    } catch (e) {
      const err = fromFirebase(e);
      if (err.status === 401) throw badRequest('La contraseña actual no es correcta');
      throw err;
    }
    try {
      await updatePassword(fbUser, data.newPassword);
    } catch (e) {
      throw fromFirebase(e);
    }
    await batched(ctx, (w) => w.update(ref(ctx, 'users', user.id), { mustChangePassword: false, passwordChangedAt: nowIso() }));
    (ctx.user as Profile & { mustChangePassword?: boolean }).mustChangePassword = false;
    await audit(ctx, { action: 'CAMBIO_CONTRASENA', entity: 'User', entityId: user.id });
  });

  r.patch('/auth/profile', { access: 'auth' }, async ({ ctx, user, body }) => {
    const data = parse(z.object({ name: z.string().trim().min(2).max(120), phone: z.string().trim().max(30).nullable().optional() }), body);
    const update = { name: data.name, phone: data.phone ?? null, updatedAt: nowIso() };
    await batched(ctx, (w) => w.update(ref(ctx, 'users', user.id), update));
    Object.assign(ctx.user!, update);
    invalidate(ctx, 'users');
    return { user: serializeUser(ctx.user!) };
  });

  /** Aceptación de la información de privacidad por el cliente en su primer acceso al portal. */
  r.post('/auth/accept-privacy', { access: 'client' }, async ({ ctx, user }) => {
    const at = nowIso();
    const b = writeBatch(ctx.db);
    b.update(ref(ctx, 'users', user.id), { privacyAcceptedAt: at });
    b.set(ref(ctx, 'inbox', `privacy_${user.id}`), { type: 'PRIVACY', clientId: user.clientId, uid: user.id, at, createdAt: at });
    await b.commit();
    (ctx.user as Profile & { privacyAcceptedAt?: string }).privacyAcceptedAt = at;
    return { user: serializeUser(ctx.user!) };
  });

  /** Sesiones: Firebase no permite listarlas; se informa de la actual. */
  r.get('/auth/sessions', { access: 'auth' }, ({ ctx }) => [
    { id: 'actual', current: true, ip: null, userAgent: navigator.userAgent, createdAt: ctx.auth.currentUser?.metadata.lastSignInTime ? new Date(ctx.auth.currentUser.metadata.lastSignInTime).toISOString() : null, lastActivityAt: nowIso() },
  ]);

  /** Cierra la sesión en todos los dispositivos (también en este). */
  r.delete('/auth/sessions', { access: 'auth' }, async ({ ctx, user }) => {
    await audit(ctx, { action: 'CERRAR_SESIONES', entity: 'User', entityId: user.id, summary: 'Cierre de todas sus sesiones' });
    await batched(ctx, (w) => w.update(ref(ctx, 'users', user.id), { revokedAt: revokeNow(), updatedAt: nowIso() }));
    return { ok: true };
  });

  r.post('/auth/forgot-password', { access: 'public' }, async ({ ctx, body }) => {
    const { email } = parse(z.object({ email: z.string().trim().toLowerCase().email('Correo no válido') }), body);
    ctx.auth.languageCode = 'es';
    try {
      await sendPasswordResetEmail(ctx.auth, email, { url: `${ctx.appUrl}/login` });
    } catch (e) {
      // Misma respuesta exista o no el usuario (no se revela información).
      const code = (e as { code?: string }).code;
      if (code === 'auth/too-many-requests' || code === 'auth/network-request-failed') throw fromFirebase(e);
    }
    return { ok: true, message: 'Si el correo corresponde a una cuenta activa, recibirá un enlace para restablecer la contraseña.' };
  });

  /**
   * Enlace del correo de acceso o de recuperación (/accion?mode=resetPassword&oobCode=…), si en la
   * consola de Firebase se ha personalizado la URL de acción para que apunte a esta aplicación.
   */
  r.get('/auth/action', { access: 'public' }, async ({ ctx, query }) => {
    const { oobCode } = parse(z.object({ oobCode: reqStr(400, 'Enlace no válido') }), query);
    try {
      return { email: await verifyPasswordResetCode(ctx.auth, oobCode) };
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (code.includes('expired') || code.includes('invalid-action-code')) throw badRequest('El enlace no es válido o ha caducado. Solicite uno nuevo desde «¿Ha olvidado su contraseña?».');
      throw fromFirebase(e);
    }
  });

  r.post('/auth/action', { access: 'public' }, async ({ ctx, body }) => {
    const data = parse(z.object({ oobCode: reqStr(400, 'Enlace no válido'), password: passwordSchema }), body);
    try {
      await confirmPasswordReset(ctx.auth, data.oobCode, data.password);
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      if (code.includes('expired') || code.includes('invalid-action-code')) throw badRequest('El enlace no es válido o ha caducado. Solicite uno nuevo desde «¿Ha olvidado su contraseña?».');
      throw fromFirebase(e);
    }
    return { ok: true };
  });

  // ── Instalación inicial: crea el primer administrador y la configuración por defecto ──

  const rulesMissing = () =>
    new ApiError(503, 'Las reglas de seguridad de SATGest no están publicadas en Firestore. Publique el archivo firestore.rules en la consola de Firebase: Firestore Database → Reglas.', 'RULES_MISSING');

  /** Averigua por la API REST de Firestore por qué no responde (base de datos sin crear, reglas…). */
  const diagnoseFirestore = async (ctx: Ctx): Promise<ApiError> => {
    const path = `projects/${ctx.options.projectId}/databases/(default)/documents/public/company`;
    const url = ctx.emulator
      ? `http://${ctx.emulator.firestoreHost}:${ctx.emulator.firestorePort}/v1/${path}`
      : `https://firestore.googleapis.com/v1/${path}?key=${encodeURIComponent(ctx.options.apiKey ?? '')}`;
    try {
      const res = await fetch(url);
      const text = await res.text();
      if (res.status === 404 && /database .* does not exist/i.test(text)) return fromFirebase({ code: 'not-found', message: text });
      if (res.status === 403) return rulesMissing();
    } catch {
      /* sin conexión */
    }
    return new ApiError(503, 'No hay conexión con la base de datos de Firebase. Revise su conexión a Internet y vuelva a intentarlo.', 'UNAVAILABLE');
  };

  r.get('/setup/status', { access: 'public' }, async ({ ctx }) => {
    const TIMEOUT = Symbol('timeout');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Si la base de datos no existe, el SDK reintenta sin dar error: se espera un tiempo limitado.
      const s = await Promise.race([
        getDoc(doc(ctx.db, 'public', 'company')),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(TIMEOUT), 10_000);
        }),
      ]);
      return { needsSetup: !s.exists() };
    } catch (e) {
      if (e === TIMEOUT) throw await diagnoseFirestore(ctx);
      // public/company es de lectura pública: si se deniega, faltan las reglas de SATGest.
      if ((e as { code?: string }).code === 'permission-denied') throw rulesMissing();
      throw fromFirebase(e);
    } finally {
      clearTimeout(timer);
    }
  });

  r.post('/setup', { access: 'public' }, async ({ ctx, body }) => {
    const data = parse(
      z.object({
        companyName: reqStr(150, 'Indique el nombre de la entidad'),
        name: z.string().trim().min(2, 'Indique su nombre').max(120),
        email: z.string().trim().toLowerCase().email('Correo no válido'),
        password: passwordSchema,
      }),
      body,
    );
    const pub = await getDoc(doc(ctx.db, 'public', 'company'));
    if (pub.exists()) throw conflict('El sistema ya está instalado. Inicie sesión.');
    session.reset();
    let uid: string;
    // Instalación interrumpida (se cerró la página, se cortó la conexión…): la misma persona la
    // completa repitiéndola con su correo y contraseña.
    let resumed = false;
    try {
      uid = (await createUserWithEmailAndPassword(ctx.auth, data.email, data.password)).user.uid;
    } catch (e) {
      if ((e as { code?: string }).code !== 'auth/email-already-in-use') throw fromFirebase(e);
      try {
        uid = (await signInWithEmailAndPassword(ctx.auth, data.email, data.password)).user.uid;
      } catch (e2) {
        const code = (e2 as { code?: string }).code;
        if (code === 'auth/too-many-requests' || code === 'auth/network-request-failed') throw fromFirebase(e2);
        throw conflict('Ya existe una cuenta con ese correo. Si empezó la instalación con él, escriba la misma contraseña para completarla.');
      }
      const setup = await getDoc(doc(ctx.db, 'meta', 'setup')).catch((err) => {
        throw fromFirebase(err);
      });
      if (setup.exists()) {
        if (setup.data().adminUid !== uid) {
          await signOut(ctx.auth).catch(() => undefined);
          throw forbidden('El sistema ya ha sido instalado por otra persona. Inicie sesión con su cuenta.');
        }
        resumed = true;
      }
    }
    const now = nowIso();
    // 1) Reserva la instalación y crea el perfil de administrador (las reglas solo lo permiten una vez).
    const b1 = writeBatch(ctx.db);
    b1.set(ref(ctx, 'meta', 'setup'), { adminUid: uid, createdAt: now });
    b1.set(ref(ctx, 'users', uid), {
      email: data.email,
      name: data.name,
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
    try {
      if (!resumed) await b1.commit();
    } catch (e) {
      await signOut(ctx.auth).catch(() => undefined);
      const err = fromFirebase(e);
      throw err.status === 403 ? forbidden('El sistema ya ha sido instalado por otra persona. Inicie sesión con su cuenta.') : err;
    }
    const user = await session.loadProfile();
    // 2) Configuración inicial (ya como administrador).
    const company = { ...COMPANY_DEFAULTS, name: data.companyName, legalName: data.companyName, updatedAt: now };
    const id = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    const catalog = {
      branches: [{ id: id(), code: 'CENTRAL', name: 'Sede central', address: null, city: null, phone: null, email: null, active: true, createdAt: now }],
      departments: DEPARTMENTS.map((name) => ({ id: id(), name, description: null, active: true, createdAt: now })),
      taxRates: TAX_RATES.map((t) => ({ id: id(), ...t, active: true })),
      categories: CATEGORIES.map((name, i) => ({ id: id(), name, sortOrder: i, active: true })),
    };
    await batched(ctx, (w) => {
      w.set(ref(ctx, 'config', 'company'), company);
      w.set(ref(ctx, 'config', 'catalog'), catalog);
      writePublicCompany(w, ctx, company, catalog, null);
      w.update(ref(ctx, 'users', uid), { branchId: catalog.branches[0]!.id });
    });
    invalidate(ctx, 'company', 'catalog', 'users');
    user.branchId = catalog.branches[0]!.id;
    await audit(ctx, { action: 'INSTALAR', entity: 'System', summary: `Instalación inicial · ${data.companyName}` });
    return { user: serializeUser(user), csrfToken: '' };
  });
}

export const isProfile = (x: unknown): x is Profile => !!x && typeof x === 'object' && 'role' in x;
export { plain };
