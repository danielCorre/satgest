import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Navigate } from 'react-router';
import { Database } from 'lucide-react';
import { Alert, Button, Input, Loading } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PublicShell } from '@/layouts/PublicShell';

/** Errores de configuración del proyecto de Firebase: reintentar no sirve hasta corregirlos en la consola. */
const SETUP_ERRORS = ['DB_MISSING', 'RULES_MISSING', 'UNAVAILABLE'];
export const useSetupStatus = () =>
  useQuery({
    queryKey: ['setup-status'],
    queryFn: () => api.get<{ needsSetup: boolean }>('/setup/status'),
    staleTime: 60_000,
    retry: (count, err) => count < 1 && !(err instanceof ApiError && SETUP_ERRORS.includes(err.code ?? '')),
  });

/**
 * Instalación inicial (solo la primera vez, con la base de datos vacía): crea la cuenta del
 * administrador y la configuración por defecto. Las reglas de Firestore impiden repetirla.
 */
export function SetupPage() {
  const status = useSetupStatus();
  const { refresh, user } = useAuth();
  const qc = useQueryClient();
  const [v, setV] = useState({ companyName: '', name: '', email: '', password: '', repeat: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status.isLoading) return <PublicShell><Loading /></PublicShell>;
  if (status.error)
    return (
      <PublicShell>
        <div className="card p-6">
          <h1 className="text-lg font-semibold">Instalación inicial</h1>
          <Alert tone="red" title="Configuración de Firebase pendiente" className="mt-4">
            {status.error.message}
          </Alert>
          <Button className="mt-4" variant="secondary" onClick={() => void status.refetch()}>
            Volver a comprobar
          </Button>
        </div>
      </PublicShell>
    );
  if (status.data && !status.data.needsSetup) return <Navigate to={user ? '/' : '/login'} replace />;

  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setError(null);
    if (v.password !== v.repeat) return setErrors({ repeat: 'Las contraseñas no coinciden' });
    setBusy(true);
    try {
      await api.post('/setup', { companyName: v.companyName, name: v.name, email: v.email, password: v.password });
      await refresh();
      await qc.invalidateQueries();
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      setError(err instanceof Error ? err.message : 'No se pudo completar la instalación');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicShell>
      <div className="card p-6">
        <h1 className="text-lg font-semibold">Instalación inicial</h1>
        <p className="mt-1 text-sm text-slate-500">
          La base de datos está vacía. Cree la cuenta de administración; después podrá completar los datos de la entidad, dar de alta al personal y revisar las plantillas.
        </p>
        <form onSubmit={submit} className="mt-5 space-y-4">
          {error && <Alert tone="red">{error}</Alert>}
          <Input label="Nombre de la entidad" required value={v.companyName} onChange={set('companyName')} error={errors.companyName} autoFocus />
          <Input label="Su nombre" required value={v.name} onChange={set('name')} error={errors.name} />
          <Input label="Correo electrónico" type="email" autoComplete="username" required value={v.email} onChange={set('email')} error={errors.email} />
          <Input label="Contraseña" type="password" autoComplete="new-password" required value={v.password} onChange={set('password')} error={errors.password} hint="Mínimo 10 caracteres, con letras y números." />
          <Input label="Repita la contraseña" type="password" autoComplete="new-password" required value={v.repeat} onChange={set('repeat')} error={errors.repeat} />
          <Button type="submit" variant="primary" className="w-full" loading={busy}>
            Crear administrador y empezar
          </Button>
        </form>
      </div>
    </PublicShell>
  );
}

/** La web se ha publicado sin los datos del proyecto de Firebase (src/firebase-config.ts). */
export function NotConfiguredPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-surface p-4">
      <div className="card max-w-lg p-6">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-lg bg-action-500 text-white">
            <Database className="size-5" />
          </div>
          <h1 className="text-lg font-semibold">Falta conectar la base de datos</h1>
        </div>
        <p className="mt-4 text-sm text-slate-600">
          Esta aplicación guarda los datos en un proyecto de Firebase (Authentication y Firestore). Para ponerla en marcha, copie la configuración web del proyecto en el archivo{' '}
          <code className="rounded bg-slate-100 px-1">apps/web/src/firebase-config.ts</code> del repositorio y vuelva a publicarla.
        </p>
        <p className="mt-3 text-sm text-slate-600">
          Los pasos completos están en <code className="rounded bg-slate-100 px-1">docs/DESPLIEGUE.md</code>.
        </p>
      </div>
    </div>
  );
}
