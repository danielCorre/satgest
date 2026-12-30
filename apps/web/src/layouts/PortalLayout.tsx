import clsx from 'clsx';
import { ShieldCheck, Wrench } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { Button, Checkbox } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth, type SessionUser } from '@/lib/auth';
import { useAction } from '@/lib/hooks';
import { useCompany } from '@/lib/queries';
import { NotificationBell, ProfileMenu } from './StaffLayout';

const LINKS = [
  { to: '/portal', label: 'Inicio', end: true },
  { to: '/portal/reparaciones', label: 'Reparaciones' },
  { to: '/portal/presupuestos', label: 'Presupuestos' },
  { to: '/portal/equipos', label: 'Mis equipos' },
];

/** Área privada del cliente. */
export function PortalLayout() {
  const { logout, user } = useAuth();
  const company = useCompany();
  return (
    <div className="min-h-screen">
      <header className="bg-brand-900">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5">
          <Link to="/portal" className="flex items-center gap-2.5">
            {company.data?.logo ? (
              <img src={company.data?.logo ?? undefined} alt="" className="h-8 max-w-[110px] rounded bg-white object-contain p-0.5" />
            ) : (
              <div className="flex size-8 items-center justify-center rounded-lg bg-action-500 text-white">
                <Wrench className="size-4" />
              </div>
            )}
            <span className="hidden font-semibold text-white sm:inline">{company.data?.name ?? 'Servicio técnico'}</span>
            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-white/85">Área de clientes</span>
          </Link>
          <div className="ml-auto flex items-center gap-1 rounded-md bg-white">
            <NotificationBell portal />
            <ProfileMenu onLogout={logout} profilePath="/portal/perfil" />
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3">
          {LINKS.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.end}
              className={({ isActive }) => clsx('rounded-t-md px-3 py-2 text-sm font-medium whitespace-nowrap', isActive ? 'bg-surface text-brand-900' : 'text-white/85 hover:text-white')}
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{user && !user.privacyAccepted ? <PrivacyConsent privacyNotice={company.data?.privacyNotice ?? ''} /> : <Outlet />}</main>
    </div>
  );
}

/** Primer acceso al portal: el cliente debe aceptar la información sobre protección de datos. */
function PrivacyConsent({ privacyNotice }: { privacyNotice: string }) {
  const { setUser } = useAuth();
  const [accept, setAccept] = useState(false);
  const save = useAction(() => api.post<{ user: SessionUser }>('/auth/accept-privacy'), { onSuccess: (r) => setUser(r.user) });
  return (
    <div className="card mx-auto max-w-2xl p-6">
      <div className="flex items-center gap-2">
        <ShieldCheck className="size-5 text-action-600" />
        <h1 className="text-lg font-semibold">Información sobre protección de datos</h1>
      </div>
      <p className="mt-2 text-sm text-slate-600">Antes de usar el área de clientes, lea cómo tratamos sus datos.</p>
      <div className="mt-4 max-h-80 overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-3 text-sm whitespace-pre-line text-slate-700">{privacyNotice || 'Sus datos se tratan para gestionar las reparaciones de sus equipos.'}</div>
      <div className="mt-4">
        <Checkbox label="He leído y acepto la información sobre protección de datos." checked={accept} onChange={(e) => setAccept(e.target.checked)} />
      </div>
      <Button variant="primary" className="mt-4" disabled={!accept} loading={save.isPending} onClick={() => save.mutate()}>
        Aceptar y continuar
      </Button>
    </div>
  );
}
