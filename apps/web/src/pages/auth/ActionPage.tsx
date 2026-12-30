import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Alert, Button, Input, Loading } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { PublicShell } from '@/layouts/PublicShell';

/**
 * Enlace de los correos de Firebase (alta de cuenta y recuperación de contraseña):
 * /accion?mode=resetPassword&oobCode=…  Se usa cuando en la consola de Firebase la URL de acción
 * apunta a esta aplicación; si no, Firebase muestra su propia página para elegir la contraseña.
 */
export function ActionPage() {
  const [params] = useSearchParams();
  const mode = params.get('mode');
  const oobCode = params.get('oobCode') ?? '';
  const info = useQuery({
    queryKey: ['auth-action', oobCode],
    queryFn: () => api.get<{ email: string }>(`/auth/action?oobCode=${encodeURIComponent(oobCode)}`),
    enabled: mode === 'resetPassword' && !!oobCode,
    retry: false,
  });
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldError(undefined);
    if (password !== repeat) {
      setFieldError('Las contraseñas no coinciden');
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/action', { oobCode, password });
      setDone(true);
    } catch (err) {
      if (err instanceof ApiError && err.fields?.password) setFieldError(err.fields.password);
      else setError(err instanceof Error ? err.message : 'Error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicShell>
      <div className="card p-6">
        <h1 className="text-lg font-semibold">Elegir contraseña</h1>
        {mode !== 'resetPassword' || !oobCode ? (
          <Alert tone="red" className="mt-4">
            El enlace no es válido. Ábralo directamente desde el correo recibido.
          </Alert>
        ) : info.isLoading ? (
          <Loading />
        ) : info.isError ? (
          <div className="mt-4 space-y-4">
            <Alert tone="red">{(info.error as Error).message}</Alert>
            <Link to="/recuperar" className="link">
              Solicitar un enlace nuevo →
            </Link>
          </div>
        ) : done ? (
          <div className="mt-4 space-y-4">
            <Alert tone="green">Contraseña guardada. Ya puede iniciar sesión.</Alert>
            <Link to="/login" className="link">
              Ir al inicio de sesión →
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-4 space-y-4">
            <p className="text-sm text-slate-600">
              Cuenta: <span className="font-medium">{info.data?.email}</span>
            </p>
            {error && <Alert tone="red">{error}</Alert>}
            <Input label="Nueva contraseña" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} hint="Mínimo 10 caracteres, con letras y números." error={fieldError} />
            <Input label="Repita la contraseña" type="password" autoComplete="new-password" required value={repeat} onChange={(e) => setRepeat(e.target.value)} />
            <Button type="submit" variant="primary" className="w-full" loading={busy}>
              Guardar contraseña
            </Button>
          </form>
        )}
      </div>
    </PublicShell>
  );
}
