import { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router';
import { Alert, Button, Input } from '@/components/ui';
import { api, ApiError, takeLogoutReason } from '@/lib/api';
import { useAuth, type SessionUser } from '@/lib/auth';
import { PublicShell } from '@/layouts/PublicShell';
import { useSetupStatus } from './Setup';

/** Destino tras iniciar sesión: cambio de contraseña obligatorio, página solicitada o inicio según el rol. */
function destination(u: SessionUser, from?: string) {
  if (u.mustChangePassword) return u.role === 'CLIENTE' ? '/portal/perfil' : '/perfil';
  const home = u.role === 'CLIENTE' ? '/portal' : u.permissions.includes('dashboard.view') ? '/' : '/tickets';
  return from && (u.role === 'CLIENTE' ? from.startsWith('/portal') : !from.startsWith('/portal')) ? from : home;
}

export function LoginPage() {
  const { login, user } = useAuth();
  const loc = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice] = useState(takeLogoutReason);
  const [busy, setBusy] = useState(false);
  const from = (loc.state as { from?: string } | null)?.from;
  const setup = useSetupStatus();

  // Al establecerse la sesión, el propio renderizado redirige (una sola navegación, sin carreras).
  if (user) return <Navigate to={destination(user, from)} replace />;
  if (setup.data?.needsSetup) return <Navigate to="/instalacion" replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo iniciar sesión');
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicShell>
      <div className="card p-6">
        <h1 className="text-lg font-semibold">Iniciar sesión</h1>
        <p className="mt-1 text-sm text-slate-500">Acceso para el personal del servicio técnico y clientes con cuenta.</p>
        <form onSubmit={submit} className="mt-5 space-y-4">
          {setup.error && (
            <Alert tone="red" title="Configuración de Firebase pendiente">
              {setup.error.message}
            </Alert>
          )}
          {error ? <Alert tone="red">{error}</Alert> : notice && <Alert tone="orange">{notice}</Alert>}
          <Input label="Correo electrónico" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          <Input label="Contraseña" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          <Button type="submit" variant="primary" className="w-full" loading={busy}>
            Entrar
          </Button>
        </form>
        <div className="mt-4 flex justify-between text-sm">
          <Link to="/recuperar" className="link">
            ¿Ha olvidado su contraseña?
          </Link>
        </div>
      </div>
      <div className="card mt-4 p-4 text-sm">
        <p className="font-medium">¿Tiene un equipo en reparación?</p>
        <p className="mt-1 text-slate-500">Consulte su estado sin necesidad de cuenta con el número de reparación y el código de su resguardo.</p>
        <Link to="/seguimiento" className="mt-2 inline-block link">
          Consultar estado de una reparación →
        </Link>
      </div>
    </PublicShell>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <PublicShell>
      <div className="card p-6">
        <h1 className="text-lg font-semibold">Recuperar contraseña</h1>
        {done ? (
          <Alert tone="green" className="mt-4">
            {done}
          </Alert>
        ) : (
          <form
            className="mt-4 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                const r = await api.post<{ message: string }>('/auth/forgot-password', { email });
                setDone(r.message);
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Error');
              } finally {
                setBusy(false);
              }
            }}
          >
            <p className="text-sm text-slate-500">Indique el correo de su cuenta y le enviaremos un enlace para crear una nueva contraseña. Revise también la carpeta de correo no deseado.</p>
            {error && <Alert tone="red">{error}</Alert>}
            <Input label="Correo electrónico" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            <Button type="submit" variant="primary" className="w-full" loading={busy}>
              Enviar enlace
            </Button>
          </form>
        )}
        <Link to="/login" className="mt-4 inline-block text-sm link">
          ← Volver al inicio de sesión
        </Link>
      </div>
    </PublicShell>
  );
}
