import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useToast } from '@/components/feedback';
import { ApiError, openDocument, type Query } from './api';

/**
 * Mutación con gestión de errores estándar: muestra el mensaje de la API, guarda los
 * errores por campo para el formulario e invalida las consultas indicadas al terminar.
 */
export function useAction<TVars = void, TRes = unknown>(
  fn: (vars: TVars) => Promise<TRes>,
  opts: { success?: string | ((r: TRes) => string); invalidate?: QueryKey[]; onSuccess?: (r: TRes, vars: TVars) => void; onError?: (e: unknown) => void; /** false: el formulario muestra los errores en línea, sin aviso flotante. */ errorToast?: boolean } = {},
) {
  const qc = useQueryClient();
  const toast = useToast();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const m = useMutation({
    mutationFn: fn,
    onMutate: () => setFieldErrors({}),
    onSuccess: async (r, vars) => {
      if (opts.invalidate) await Promise.all(opts.invalidate.map((k) => qc.invalidateQueries({ queryKey: k })));
      if (opts.success) toast.success(typeof opts.success === 'function' ? opts.success(r) : opts.success);
      opts.onSuccess?.(r, vars);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.fields) setFieldErrors(e.fields);
      const detail = e instanceof ApiError && e.fields ? Object.values(e.fields)[0] : null;
      if (opts.errorToast !== false) toast.error(detail && e.message === 'Datos no válidos' ? `Revise los datos: ${detail}` : e);
      opts.onError?.(e);
    },
  });
  return { ...m, fieldErrors, setFieldErrors };
}

/** Estado de formulario sencillo con actualización por campo. */
export function useForm<T extends Record<string, unknown>>(initial: T) {
  const [values, setValues] = useState<T>(initial);
  const set = <K extends keyof T>(key: K, value: T[K]) => setValues((v) => ({ ...v, [key]: value }));
  const bind = <K extends keyof T>(key: K) => ({
    value: (values[key] ?? '') as string,
    onChange: (e: { target: { value: string } }) => set(key, e.target.value as T[K]),
  });
  return { values, set, setValues, bind, reset: () => setValues(initial) };
}

/** Filtros de listado guardados en la URL (permite compartir y volver atrás). */
export function useUrlFilters<T extends Record<string, string>>(defaults: T) {
  const [sp, setSp] = useSearchParams();
  const filters = Object.fromEntries(Object.entries(defaults).map(([k, d]) => [k, sp.get(k) ?? d])) as T;
  const setFilter = (patch: Partial<T>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || v === '' || v === defaults[k]) next.delete(k);
      else next.set(k, String(v));
    }
    if (!('page' in patch)) next.delete('page');
    setSp(next, { replace: true });
  };
  return { filters, setFilter };
}

/** Convierte strings vacíos en null antes de enviar a la API. */
export function clean<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = v === '' ? null : v;
  return out as T;
}

/** Abre en una pestaña nueva un documento protegido de la API (PDF) y avisa si falla. */
export function useOpenDocument() {
  const toast = useToast();
  return (path: string, params?: Query) => {
    openDocument(path, params).catch((e) => toast.error(e));
  };
}
