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
  apiKey: 'AIzaSyB5_Gn4dXCqByeX7fJNVAHVJNBU5QrR1zg',
  authDomain: 'satgest-373d6.firebaseapp.com',
  projectId: 'satgest-373d6',
  storageBucket: 'satgest-373d6.firebasestorage.app',
  messagingSenderId: '1087476642653',
  appId: '1:1087476642653:web:3c968d661aa1d7005beeb4',
};
