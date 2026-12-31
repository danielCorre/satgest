import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { connectAuthEmulator, getAuth, onAuthStateChanged, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, initializeFirestore, memoryLocalCache, onSnapshot } from 'firebase/firestore';
import type { Ctx, EmulatorHosts, Profile } from './core/context';
import { plain } from './core/db';
import { ApiError, forbidden, fromFirebase, unauthorized } from './core/errors';
import { STAFF_ROLES } from './core/permissions';
import { FileResult, Router } from './core/router';
import { registerAnalytics } from './modules/analytics';
import { registerAuth } from './modules/auth';
import { registerBackups, registerFiles } from './modules/admin';
import { registerClients } from './modules/clients';
import { registerDevices } from './modules/devices';
import { registerNotifications } from './modules/notifications';
import { registerPortal } from './modules/portal';
import { PROCESSOR_ROLES, startProcessor } from './modules/processor';
import { registerQuotes } from './modules/quotes';
import { registerSettings } from './modules/settings';
import { registerTechnical } from './modules/technical';
import { registerTickets } from './modules/tickets';
import { registerUsers } from './modules/users';

export { ApiError, FileResult };
export type { EmulatorHosts };

export interface BackendConfig {
  firebase: FirebaseOptions;
  /** Dirección pública de la web, sin barra final (para enlaces, QR y formularios). */
  appUrl: string;
  emulator?: EmulatorHosts | null;
  /** Nombre de la instancia de Firebase (para tener varias en las pruebas). */
  name?: string;
}

export type Backend = ReturnType<typeof createBackend>;

/** Cierre automático de la sesión: tras 2 horas sin actividad y, en todo caso, a las 12 horas. */
export const SESSION_IDLE_MINUTES = 120;
export const SESSION_MAX_HOURS = 12;
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/**
 * «Servidor» de la aplicación, ejecutado en el navegador sobre Firebase (Authentication +
 * Firestore). Mantiene las rutas de la antigua API REST, así que las pantallas no cambian.
 * La seguridad la imponen las reglas de Firestore (firestore.rules), no este código.
 */
export function createBackend(cfg: BackendConfig) {
  const app = initializeApp(cfg.firebase, cfg.name);
  const db = initializeFirestore(app, { localCache: memoryLocalCache(), ignoreUndefinedProperties: true });
  const auth = getAuth(app);
  const emulator = cfg.emulator ?? null;
  if (emulator) {
    connectAuthEmulator(auth, `http://${emulator.auth}`, { disableWarnings: true });
    connectFirestoreEmulator(db, emulator.firestoreHost, emulator.firestorePort);
  }

  const changeListeners = new Set<(what: string) => void>();
  const unauthorizedListeners = new Set<(reason: string) => void>();
  const errorListeners = new Set<(msg: string) => void>();

  const ctx: Ctx = {
    app,
    db,
    auth,
    options: cfg.firebase,
    emulator,
    appUrl: cfg.appUrl.replace(/\/+$/, ''),
    user: null,
    live: {},
    cache: new Map(),
    emitChange: (what) => changeListeners.forEach((l) => l(what)),
  };

  let processor: { stop(): void } | null = null;
  let profileUnsub: (() => void) | null = null;
  let loading: Promise<Profile> | null = null;
  let stopSessionTimer: (() => void) | null = null;

  // Última actividad, compartida entre las pestañas abiertas del mismo navegador.
  const activityKey = `satgest.actividad.${cfg.firebase.projectId ?? ''}`;
  const lastActivity = () => {
    try {
      return Number(globalThis.localStorage?.getItem(activityKey) ?? 0) || 0;
    } catch {
      return 0;
    }
  };
  const touch = () => {
    try {
      globalThis.localStorage?.setItem(activityKey, String(Date.now()));
    } catch {
      /* almacenamiento no disponible */
    }
  };

  /** Motivo por el que la sesión debe cerrarse por tiempo, o null si sigue vigente. */
  const sessionExpired = async (): Promise<string | null> => {
    const u = auth.currentUser;
    if (!u) return null;
    const started = Number((await u.getIdTokenResult()).claims.auth_time) * 1000;
    if (Date.now() - started > SESSION_MAX_HOURS * 3_600_000) return `Su sesión ha caducado (${SESSION_MAX_HOURS} horas). Inicie sesión de nuevo.`;
    if (Date.now() - Math.max(lastActivity(), started) > SESSION_IDLE_MINUTES * 60_000) return 'Su sesión se ha cerrado por inactividad. Inicie sesión de nuevo.';
    return null;
  };

  /** Vigila la inactividad mientras haya una sesión abierta en un navegador. */
  const startSessionTimer = () => {
    if (typeof window === 'undefined' || stopSessionTimer) return;
    let lastTouch = 0;
    const onActivity = () => {
      if (Date.now() - lastTouch < 30_000) return;
      lastTouch = Date.now();
      touch();
    };
    onActivity();
    for (const ev of ACTIVITY_EVENTS) window.addEventListener(ev, onActivity, { passive: true });
    const timer = setInterval(() => {
      sessionExpired()
        .then((why) => (why ? kick(why) : undefined))
        .catch(() => undefined);
    }, 60_000);
    stopSessionTimer = () => {
      clearInterval(timer);
      for (const ev of ACTIVITY_EVENTS) window.removeEventListener(ev, onActivity);
      stopSessionTimer = null;
    };
  };

  const reset = () => {
    for (const l of Object.values(ctx.live)) l.stop();
    ctx.live = {};
    ctx.cache.clear();
    processor?.stop();
    processor = null;
    profileUnsub?.();
    profileUnsub = null;
    stopSessionTimer?.();
    ctx.user = null;
    loading = null;
  };

  const kick = async (reason: string) => {
    reset();
    await signOut(auth).catch(() => undefined);
    unauthorizedListeners.forEach((l) => l(reason));
  };

  /** Comprueba el perfil: existe, está activo y la sesión no se ha cerrado desde administración. */
  const checkProfile = async (p: Profile) => {
    // Personal o usuarios del portal vinculados a un cliente.
    if (!STAFF_ROLES.includes(p.role) && !(p.role === 'CLIENTE' && p.clientId)) throw new ApiError(403, 'Su cuenta no tiene acceso a esta aplicación. Contacte con el administrador.', 'NO_ACCESS');
    if (!p.active) throw new ApiError(403, 'Usuario desactivado. Contacte con el administrador.', 'INACTIVE');
    if (p.revokedAt) {
      const tok = await auth.currentUser!.getIdTokenResult();
      if (Number(tok.claims.auth_time) < p.revokedAt) throw unauthorized('Su sesión se ha cerrado. Inicie sesión de nuevo.');
    }
  };

  const loadProfile = (): Promise<Profile> => {
    if (loading) return loading;
    loading = (async () => {
      const u = auth.currentUser;
      if (!u) throw unauthorized();
      let s;
      try {
        s = await getDoc(doc(db, 'users', u.uid));
      } catch (e) {
        throw fromFirebase(e);
      }
      if (!s.exists()) {
        await signOut(auth);
        throw forbidden('Su cuenta no tiene acceso a esta aplicación. Contacte con el administrador.');
      }
      const p = plain({ ...(s.data() as Profile), id: s.id });
      try {
        await checkProfile(p);
      } catch (e) {
        await signOut(auth);
        throw e;
      }
      const expired = await sessionExpired();
      if (expired) {
        await kick(expired);
        throw unauthorized(expired);
      }
      ctx.user = p;
      startSessionTimer();
      // Perfil en vivo: cambios de rol, desactivación o cierre de sesiones se aplican al momento.
      profileUnsub = onSnapshot(
        doc(db, 'users', u.uid),
        (snap) => {
          // Solo cuentan los datos confirmados por el servidor (no los cambios locales aún sin validar).
          if (snap.metadata.hasPendingWrites) return;
          if (!snap.exists()) return void kick('Su usuario ha sido eliminado.');
          const next = plain({ ...(snap.data() as Profile), id: snap.id });
          const roleChanged = ctx.user && ctx.user.role !== next.role;
          checkProfile(next)
            .then(() => {
              if (roleChanged) return void kick('Sus permisos han cambiado. Inicie sesión de nuevo.');
              if (ctx.user) Object.assign(ctx.user, next);
              ctx.emitChange('profile');
            })
            .catch((e: Error) => void kick(e.message));
        },
        () => undefined,
      );
      if (PROCESSOR_ROLES.includes(p.role)) processor = startProcessor(ctx, (msg) => errorListeners.forEach((l) => l(msg)));
      return p;
    })();
    loading.catch(() => {
      loading = null;
    });
    return loading;
  };

  // Cierre de sesión en otra pestaña o caducidad de la sesión de Firebase.
  onAuthStateChanged(auth, (u) => {
    if (!u && ctx.user) {
      reset();
      unauthorizedListeners.forEach((l) => l('Sesión cerrada'));
    }
  });

  const router = new Router();
  registerAuth(router, { loadProfile, reset });
  registerUsers(router);
  registerSettings(router);
  registerClients(router);
  registerDevices(router);
  registerTickets(router);
  registerTechnical(router);
  registerQuotes(router);
  registerAnalytics(router);
  registerNotifications(router);
  registerPortal(router);
  registerFiles(router);
  registerBackups(router);

  return {
    ctx,
    /** Ejecuta una ruta (GET /tickets/:id…) como si fuera una petición a la API. */
    async request(method: string, path: string, body?: unknown): Promise<unknown> {
      await auth.authStateReady();
      if (auth.currentUser && !ctx.user && !path.startsWith('/auth/login') && !path.startsWith('/setup')) {
        await loadProfile().catch((e) => {
          if (!path.startsWith('/public') && !path.startsWith('/auth/forgot') && !path.startsWith('/auth/action')) throw e;
        });
      }
      return router.dispatch(ctx, method, path, body);
    },
    onChange(fn: (what: string) => void) {
      changeListeners.add(fn);
      return () => void changeListeners.delete(fn);
    },
    onUnauthorized(fn: (reason: string) => void) {
      unauthorizedListeners.add(fn);
      return () => void unauthorizedListeners.delete(fn);
    },
    onProcessorError(fn: (msg: string) => void) {
      errorListeners.add(fn);
      return () => void errorListeners.delete(fn);
    },
    async dispose() {
      reset();
      const { deleteApp } = await import('firebase/app');
      await deleteApp(app);
    },
  };
}
