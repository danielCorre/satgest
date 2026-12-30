import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, onUnauthorized, setCsrfToken, setSessionToken } from './api';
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
  clientId: string | null;
  mustChangePassword: boolean;
  permissions: string[];
}

interface AuthState {
  user: SessionUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<SessionUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  setUser: (u: SessionUser) => void;
  /** true si el usuario tiene alguno de los permisos indicados (la API lo vuelve a comprobar). */
  can: (...perms: string[]) => boolean;
  isStaff: boolean;
}

const AuthCtx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const qc = useQueryClient();

  const refresh = useCallback(async () => {
    try {
      const r = await api.get<{ user: SessionUser; csrfToken: string }>('/auth/me', undefined, { silent401: true });
      setCsrfToken(r.csrfToken);
      setUser(r.user);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) console.error(e);
      setCsrfToken(null);
      if (e instanceof ApiError && e.status === 401) setSessionToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    const off = onUnauthorized(() => {
      setCsrfToken(null);
      setSessionToken(null);
      setUser(null);
      qc.clear();
    });
    return () => {
      off();
    };
  }, [qc],
  );

  const login = async (email: string, password: string) => {
    const r = await api.post<{ user: SessionUser; csrfToken: string; token?: string }>('/auth/login', { email, password });
    setSessionToken(r.token);
    setCsrfToken(r.csrfToken);
    qc.clear();
    setUser(r.user);
    return r.user;
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      setCsrfToken(null);
      setSessionToken(null);
      setUser(null);
      qc.clear();
    }
  };

  const can = useCallback((...perms: string[]) => !!user && perms.some((p) => user.permissions.includes(p)), [user]);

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
