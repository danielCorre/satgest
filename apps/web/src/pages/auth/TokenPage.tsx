import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Alert, Button, Checkbox, Input, Loading } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { useCompany } from '@/lib/queries';
import { PublicShell } from '@/layouts/PublicShell';

/** Activación de cuenta del portal (/activar/:token) y restablecimiento de contraseña (/restablecer/:token). */
export function TokenPage({ mode }: { mode: 'activar' | 'restablecer' }) {
  const { token = '' } = useParams();
  const company = useCompany();
  const info = useQuery({ queryKey: ['token', token], queryFn: () => api.get<{ purpose: string; name: string; email: string }>(`/auth/token/${token}`), retry: false });
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [accept, setAccept] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const isActivation = info.data?.purpose === 'ACTIVACION';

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
      await api.post('/auth/reset-password', { token, password, acceptPrivacy: isActivation ? accept : undefined });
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
        <h1 className="text-lg font-semibold">{mode === 'activar' ? 'Activar su cuenta' : 'Nueva contraseña'}</h1>
        {info.isLoading ? (
          <Loading />
        ) : info.isError ? (
          <Alert tone="red" className="mt-4">
            {(info.error as Error).message}
          </Alert>
        ) : done ? (
          <div className="mt-4 space-y-4">
            <Alert tone="green">{isActivation ? 'Su cuenta está activa.' : 'Contraseña actualizada.'} Ya puede iniciar sesión.</Alert>
            <Link to="/login" className="link">
              Ir al inicio de sesión →
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} className="mt-4 space-y-4">
            <p className="text-sm text-slate-600">
              {info.data!.name} · <span className="text-slate-500">{info.data!.email}</span>
            </p>
            {error && <Alert tone="red">{error}</Alert>}
            <Input label="Nueva contraseña" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} hint="Mínimo 10 caracteres, con letras y números." error={fieldError} />
            <Input label="Repita la contraseña" type="password" autoComplete="new-password" required value={repeat} onChange={(e) => setRepeat(e.target.value)} />
            {isActivation && (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                <details className="mb-2 text-xs text-slate-600">
                  <summary className="cursor-pointer font-medium text-slate-700">Información sobre protección de datos</summary>
                  <p className="mt-2 whitespace-pre-line">{company.data?.privacyNotice}</p>
                </details>
                <Checkbox label="He leído y acepto la política de privacidad y el tratamiento de mis datos." checked={accept} onChange={(e) => setAccept(e.target.checked)} />
              </div>
            )}
            <Button type="submit" variant="primary" className="w-full" loading={busy} disabled={isActivation && !accept}>
              {isActivation ? 'Activar cuenta' : 'Guardar contraseña'}
            </Button>
          </form>
        )}
      </div>
    </PublicShell>
  );
}
