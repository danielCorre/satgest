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
  apiKey: 'AIzaSyCdvOfkzSOkKcXnc1B9wLrgEE849dx0z6Q',
  authDomain: 'plasma-micron-2pnh2.firebaseapp.com',
  projectId: 'plasma-micron-2pnh2',
  storageBucket: 'plasma-micron-2pnh2.firebasestorage.app',
  messagingSenderId: '766541898387',
  appId: '1:766541898387:web:ce92e719dc03225f5fe366',
};
