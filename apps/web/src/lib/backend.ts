import { createBackend, type Backend } from '../backend';
import { FIREBASE_CONFIG } from '../firebase-config';

const env = import.meta.env as Record<string, string | undefined>;
const useEmulator = env.VITE_FIREBASE_EMULATOR === 'true';

/** ¿Está la aplicación conectada a un proyecto de Firebase? */
export const firebaseConfigured = useEmulator || !!(FIREBASE_CONFIG.apiKey && FIREBASE_CONFIG.projectId);

const appUrl = () => `${window.location.origin}${import.meta.env.BASE_URL}`.replace(/\/+$/, '');

let instance: Backend | null = null;

/** Instancia única del backend (Firebase) de la aplicación. */
export function getBackend(): Backend {
  if (instance) return instance;
  if (!firebaseConfigured) throw new Error('Firebase no está configurado');
  instance = createBackend(
    useEmulator
      ? {
          firebase: { apiKey: 'demo-key', authDomain: 'localhost', projectId: env.VITE_FIREBASE_PROJECT ?? 'demo-satgest', appId: 'demo' },
          appUrl: appUrl(),
          emulator: {
            auth: env.VITE_EMULATOR_AUTH ?? '127.0.0.1:9099',
            firestoreHost: env.VITE_EMULATOR_FIRESTORE_HOST ?? '127.0.0.1',
            firestorePort: Number(env.VITE_EMULATOR_FIRESTORE_PORT ?? 8085),
          },
        }
      : { firebase: FIREBASE_CONFIG, appUrl: appUrl() },
  );
  return instance;
}
