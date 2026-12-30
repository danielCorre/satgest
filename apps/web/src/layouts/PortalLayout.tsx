import clsx from 'clsx';
import { Wrench } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router';
import { useAuth } from '@/lib/auth';
import { useCompany } from '@/lib/queries';
import { NotificationBell, ProfileMenu } from './StaffLayout';

const LINKS = [
  { to: '/portal', label: 'Inicio', end: true },
  { to: '/portal/reparaciones', label: 'Reparaciones' },
  { to: '/portal/presupuestos', label: 'Presupuestos' },
  { to: '/portal/facturas', label: 'Facturas' },
  { to: '/portal/equipos', label: 'Mis equipos' },
];

/** Área privada del cliente. */
export function PortalLayout() {
  const { logout } = useAuth();
  const company = useCompany();
  return (
    <div className="min-h-screen">
      <header className="bg-brand-900">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5">
          <Link to="/portal" className="flex items-center gap-2.5">
            {company.data?.hasLogo ? (
              <img src="/api/public/logo" alt="" className="h-8 max-w-[110px] rounded bg-white object-contain p-0.5" />
            ) : (
              <div className="flex size-8 items-center justify-center rounded-lg bg-action-500 text-white">
                <Wrench className="size-4" />
              </div>
            )}
            <span className="hidden font-semibold text-white sm:inline">{company.data?.name ?? 'Servicio técnico'}</span>
            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-slate-300">Área de clientes</span>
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
              className={({ isActive }) => clsx('rounded-t-md px-3 py-2 text-sm font-medium whitespace-nowrap', isActive ? 'bg-surface text-brand-900' : 'text-slate-300 hover:text-white')}
            >
              {l.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
