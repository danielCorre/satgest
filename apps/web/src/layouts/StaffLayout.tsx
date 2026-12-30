import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import {
  Bell,
  Boxes,
  CalendarDays,
  ChartColumn,
  ClipboardList,
  FileText,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Monitor,
  Receipt,
  Settings,
  ShieldCheck,
  Ticket,
  Timer,
  UserCog,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { api } from '@/lib/api';
import { useAuth, useUser } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { useCompany } from '@/lib/queries';
import { GlobalSearch } from '@/components/GlobalSearch';

interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  perms?: string[];
  roles?: string[];
  end?: boolean;
}

const I = 'size-[18px] shrink-0';
const NAV: { section?: string; items: NavItem[] }[] = [
  {
    items: [
      { to: '/', label: 'Panel de control', icon: <LayoutDashboard className={I} />, perms: ['dashboard.view'], end: true },
      { to: '/taller', label: 'Mi taller', icon: <Wrench className={I} />, perms: ['tech.work'] },
      { to: '/tickets', label: 'Reparaciones', icon: <Ticket className={I} />, perms: ['tickets.view'] },
      { to: '/agenda', label: 'Agenda y citas', icon: <CalendarDays className={I} />, perms: ['appointments.view'] },
    ],
  },
  {
    section: 'Clientes',
    items: [
      { to: '/clientes', label: 'Clientes', icon: <Users className={I} />, perms: ['clients.view'] },
      { to: '/equipos', label: 'Equipos', icon: <Monitor className={I} />, perms: ['devices.view'] },
      { to: '/garantias', label: 'Garantías', icon: <ShieldCheck className={I} />, perms: ['tickets.view'] },
    ],
  },
  {
    section: 'Gestión',
    items: [
      { to: '/presupuestos', label: 'Presupuestos', icon: <FileText className={I} />, perms: ['quotes.view'] },
      { to: '/facturas', label: 'Facturación', icon: <Receipt className={I} />, perms: ['invoices.view'] },
      { to: '/inventario', label: 'Inventario', icon: <Boxes className={I} />, perms: ['inventory.view'] },
      { to: '/comunicaciones', label: 'Comunicaciones', icon: <Mail className={I} />, perms: ['communications.view'] },
      { to: '/informes', label: 'Informes', icon: <ChartColumn className={I} />, perms: ['reports.view', 'dashboard.financial'] },
    ],
  },
  {
    section: 'Administración',
    items: [
      { to: '/admin/usuarios', label: 'Usuarios', icon: <UserCog className={I} />, perms: ['users.manage'] },
      { to: '/admin/configuracion', label: 'Configuración', icon: <Settings className={I} />, perms: ['settings.manage', 'templates.manage'] },
      { to: '/admin/auditoria', label: 'Auditoría y copias', icon: <ClipboardList className={I} />, perms: ['audit.view', 'backups.manage'] },
    ],
  },
];

export function StaffLayout() {
  const user = useUser();
  const { can, logout } = useAuth();
  const company = useCompany();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);

  const sections = NAV.map((s) => ({ ...s, items: s.items.filter((i) => !i.perms || can(...i.perms)) })).filter((s) => s.items.length);

  const sidebar = (
    <nav className="flex h-full flex-col bg-brand-900 text-slate-300">
      <Link to="/" className="flex items-center gap-2.5 px-4 py-4">
        {company.data?.hasLogo ? (
          <img src="/api/public/logo" alt="" className="h-8 max-w-[44px] rounded bg-white object-contain p-0.5" />
        ) : (
          <div className="flex size-8 items-center justify-center rounded-lg bg-action-500 text-white">
            <Wrench className="size-4" />
          </div>
        )}
        <div className="min-w-0 leading-tight">
          <p className="truncate font-semibold text-white">{company.data?.name ?? 'SATGest'}</p>
          <p className="text-[11px] text-slate-400">Servicio técnico</p>
        </div>
      </Link>
      <div className="flex-1 space-y-4 overflow-y-auto px-2 pb-4">
        {sections.map((s, i) => (
          <div key={i}>
            {s.section && <p className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{s.section}</p>}
            <ul className="space-y-0.5">
              {s.items.map((it) => (
                <li key={it.to}>
                  <NavLink
                    to={it.to}
                    end={it.end}
                    className={({ isActive }) =>
                      clsx('flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium', isActive ? 'bg-white/10 text-white' : 'hover:bg-white/5 hover:text-white')
                    }
                  >
                    {it.icon}
                    {it.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-white/10 px-4 py-3 text-xs text-slate-400">
        <p className="truncate text-slate-200">{user.name}</p>
        <p>{user.roleLabel}</p>
      </div>
    </nav>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-60 lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64">{sidebar}</aside>
          <button className="absolute top-3 left-66 rounded-md bg-white p-1.5" onClick={() => setOpen(false)} aria-label="Cerrar menú">
            <X className="size-5" />
          </button>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="no-print sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/95 px-3 backdrop-blur sm:px-5">
          <button className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden" onClick={() => setOpen(true)} aria-label="Abrir menú">
            <Menu className="size-5" />
          </button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-1">
            {can('tech.work') && <RunningTimer />}
            <NotificationBell />
            <ProfileMenu onLogout={logout} />
          </div>
        </header>
        {user.mustChangePassword && (
          <div className="border-b border-orange-200 bg-orange-50 px-5 py-2 text-sm text-orange-800">
            Debe cambiar su contraseña antes de continuar.{' '}
            <Link className="font-semibold underline" to="/perfil">
              Cambiar ahora
            </Link>
          </div>
        )}
        <main className="mx-auto w-full max-w-[1500px] flex-1 px-3 py-5 sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

function useClickOutside(onOutside: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [onOutside]);
  return ref;
}

interface NotificationItem {
  id: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: string | null;
  createdAt: string;
}

export function NotificationBell({ portal = false }: { portal?: boolean }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const ref = useClickOutside(() => setOpen(false));
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get<{ items: NotificationItem[]; unread: number }>('/notifications', { limit: 20 }),
    refetchInterval: 60_000,
  });
  const markAll = useAction(() => api.post('/notifications/read-all'), { invalidate: [['notifications']] });
  const markOne = useAction((id: string) => api.post(`/notifications/${id}/read`), { invalidate: [['notifications']] });
  const unread = q.data?.unread ?? 0;
  return (
    <div className="relative" ref={ref}>
      <button className="relative rounded-md p-2 text-slate-600 hover:bg-slate-100" onClick={() => setOpen((o) => !o)} aria-label={`Avisos (${unread} sin leer)`}>
        <Bell className="size-5" />
        {unread > 0 && (
          <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 w-80 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl sm:w-96">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <p className="font-semibold">Avisos</p>
            {unread > 0 && (
              <button className="text-xs link" onClick={() => markAll.mutate()}>
                Marcar todos como leídos
              </button>
            )}
          </div>
          <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
            {q.data?.items.length ? (
              q.data.items.map((n) => (
                <li key={n.id}>
                  <button
                    className={clsx('block w-full px-3 py-2.5 text-left hover:bg-slate-50', !n.readAt && 'bg-action-50/60')}
                    onClick={() => {
                      if (!n.readAt) markOne.mutate(n.id);
                      if (n.link) {
                        setOpen(false);
                        navigate(portal && !n.link.startsWith('/portal') ? '/portal' : n.link);
                      }
                    }}
                  >
                    <p className={clsx('text-sm', !n.readAt ? 'font-semibold text-slate-900' : 'text-slate-700')}>{n.title}</p>
                    {n.body && <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{n.body}</p>}
                    <p className="mt-1 text-[11px] text-slate-400">{fmtDateTime(n.createdAt)}</p>
                  </button>
                </li>
              ))
            ) : (
              <li className="px-3 py-8 text-center text-sm text-slate-500">No tiene avisos</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

interface RunningEntry {
  id: string;
  startedAt: string;
  ticket: { id: string; number: string };
}

function RunningTimer() {
  const q = useQuery({ queryKey: ['timer'], queryFn: () => api.get<RunningEntry | null>('/workshop/timer'), refetchInterval: 60_000 });
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!q.data) return null;
  const mins = Math.max(0, Math.floor((Date.now() - new Date(q.data.startedAt).getTime()) / 60000));
  return (
    <Link
      to={`/tickets/${q.data.ticket.id}?tab=trabajo`}
      className="mr-1 hidden items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200 sm:inline-flex"
      title="Cronómetro en marcha"
    >
      <Timer className="size-3.5 animate-pulse" />
      {q.data.ticket.number} · {Math.floor(mins / 60)}:{String(mins % 60).padStart(2, '0')} h
    </Link>
  );
}

export function ProfileMenu({ onLogout, profilePath = '/perfil' }: { onLogout: () => Promise<void>; profilePath?: string }) {
  const user = useUser();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(() => setOpen(false));
  const navigate = useNavigate();
  const initials = user.name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
  return (
    <div className="relative" ref={ref}>
      <button className="flex items-center gap-2 rounded-md py-1 pr-2 pl-1 hover:bg-slate-100" onClick={() => setOpen((o) => !o)} aria-label="Menú de usuario">
        <span className="flex size-8 items-center justify-center rounded-full bg-brand-800 text-xs font-semibold text-white">{initials}</span>
        <span className="hidden text-left text-xs leading-tight md:block">
          <span className="block font-medium text-slate-800">{user.name}</span>
          <span className="text-slate-500">{user.roleLabel}</span>
        </span>
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 w-56 rounded-lg border border-slate-200 bg-white py-1 shadow-xl">
          <p className="truncate border-b border-slate-100 px-3 py-2 text-xs text-slate-500">{user.email}</p>
          <Link to={profilePath} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50" onClick={() => setOpen(false)}>
            <KeyRound className="size-4 text-slate-400" /> Mi perfil y seguridad
          </Link>
          <button
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 hover:bg-red-50"
            onClick={async () => {
              await onLogout();
              navigate('/login');
            }}
          >
            <LogOut className="size-4" /> Cerrar sesión
          </button>
        </div>
      )}
    </div>
  );
}
