import type { FirebaseOptions } from 'firebase/app';

/**
 * Configuración web del proyecto de Firebase (consola de Firebase → Configuración del proyecto →
 * Tus apps → app web → «Configuración del SDK»). Estos datos identifican el proyecto y son
 * públicos por diseño: la protección de los datos la dan las reglas de Firestore y la sesión.
 *
 * Para desarrollo y pruebas con los emuladores no hace falta rellenarla
 * (VITE_FIREBASE_EMULATOR=true usa el proyecto de demostración «demo-satgest»).
 */
export const FIREBASE_CONFIG: FirebaseOptions = {
  apiKey: '',
  authDomain: '',
  projectId: '',
  storageBucket: '',
  messagingSenderId: '',
  appId: '',
};
