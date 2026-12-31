import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, onDataChange, onUnauthorized } from './api';
import type { Role } from './labels';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: Role;
  roleLabel: string;
  branchId: string | null;
  departmentId: string | null;
  mustChangePassword: boolean;
  /** Usuarios del portal: cliente al que pertenecen. */
  clientId: string | null;
  /** Clientes: ha aceptado la información de privacidad del portal. */
  privacyAccepted: boolean;
  permissions: string[];
}

interface AuthState {
  user: SessionUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<SessionUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (u: SessionUser) => void;
  /** true si el usuario tiene alguno de los permisos indicados (las reglas de Firestore lo vuelven a comprobar). */
  can: (...perms: string[]) => boolean;
  isStaff: boolean;
}

const AuthCtx = createContext<AuthState | null>(null);

/** Consultas que se refrescan cuando otros usuarios cambian datos (leen de índices en memoria). */
const LIVE_KEYS = new Set(['tickets', 'workshop', 'dashboard', 'devices', 'clients', 'quotes', 'warranties', 'search', 'notifications', 'messages', 'timer', 'board', 'communications', 'outbox']);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    try {
      const r = await api.get<{ user: SessionUser }>('/auth/me', undefined, { silent401: true });
      setUser(r.user);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) console.error(e);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const off = onUnauthorized(() => {
      setUser(null);
      qc.clear();
    });
    return () => {
      off();
    };
  }, [qc]);

  // Cambios hechos por otros usuarios: se refrescan las listas visibles (sin lecturas extra).
  useEffect(() => {
    if (!user) return;
    const off = onDataChange((what) => {
      if (what === 'profile') return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        void qc.invalidateQueries({ predicate: (q) => LIVE_KEYS.has(String(q.queryKey[0])) });
      }, 800);
    });
    return () => {
      off();
      if (timer.current) clearTimeout(timer.current);
    };
  }, [qc, user]);

  const login = async (email: string, password: string) => {
    const r = await api.post<{ user: SessionUser }>('/auth/login', { email, password });
    qc.clear();
    setUser(r.user);
    return r.user;
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setUser(null);
      qc.clear();
    }
  };

  const can = useCallback((...perms: string[]) => !!user && perms.some((p) => user.permissions?.includes(p)), [user]);

  return (
    <AuthCtx.Provider value={{ user, loading, login, logout, refresh, setUser, can, isStaff: !!user && user.role !== 'CLIENTE' }}>{children}</AuthCtx.Provider>
  );
}

export function useAuth() {
  const c = useContext(AuthCtx);
  if (!c) throw new Error('AuthProvider ausente');
  return c;
}

/** Usuario autenticado (solo dentro de rutas protegidas). */
export function useUser() {
  const { user } = useAuth();
  if (!user) throw new Error('Sin sesión');
  return user;
}
