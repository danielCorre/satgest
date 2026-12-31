import type { FirebaseApp, FirebaseOptions } from 'firebase/app';
import type { Auth } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import type { Role } from './types';

/** Perfil de usuario guardado en `users/{uid}`. */
export interface Profile {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: Role;
  active: boolean;
  branchId: string | null;
  departmentId: string | null;
  color: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  mustChangePassword?: boolean;
  /** Segundos (epoch): las sesiones iniciadas antes quedan anuladas. */
  revokedAt?: number | null;
  timer?: { ticketId: string; number: string; entryId: string; startedAt: string } | null;
  /** Solo usuarios del portal (rol CLIENTE): cliente al que pertenecen. */
  clientId?: string | null;
  /** Aceptación del aviso de privacidad en el primer acceso al portal. */
  privacyAcceptedAt?: string | null;
}

export interface EmulatorHosts {
  auth: string;
  firestoreHost: string;
  firestorePort: number;
}

/** Estado compartido por todos los módulos de una instancia del backend. */
export interface Ctx {
  app: FirebaseApp;
  db: Firestore;
  auth: Auth;
  options: FirebaseOptions;
  emulator: EmulatorHosts | null;
  /** Dirección de la web (para los códigos QR de resguardos y etiquetas). */
  appUrl: string;
  user: Profile | null;
  /** Índices resumen en vivo (solo personal). */
  live: Record<string, { stop(): void }>;
  /** Caché breve de documentos de configuración. */
  cache: Map<string, { value: unknown; at: number }>;
  /** Avisa a la interfaz de que hay datos nuevos (cambios de otros usuarios). */
  emitChange: (what: string) => void;
}
