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
  clientId: string | null;
  color: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
  mustChangePassword?: boolean;
  privacyAcceptedAt?: string | null;
  /** Segundos (epoch): las sesiones iniciadas antes quedan anuladas. */
  revokedAt?: number | null;
  timer?: { ticketId: string; number: string; entryId: string; startedAt: string } | null;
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
  /** Dirección pública de la web (para enlaces de seguimiento, QR y formularios). */
  appUrl: string;
  user: Profile | null;
  /** Índices resumen en vivo (solo personal). */
  live: Record<string, { stop(): void }>;
  /** Caché breve de documentos de configuración. */
  cache: Map<string, { value: unknown; at: number }>;
  /** Avisa a la interfaz de que hay datos nuevos (cambios de otros usuarios). */
  emitChange: (what: string) => void;
}
