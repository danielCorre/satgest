import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Link, Navigate, Outlet, RouterProvider, ScrollRestoration, useLocation } from 'react-router';
import { Button, EmptyState, Loading } from '@/components/ui';
import { StaffLayout } from '@/layouts/StaffLayout';
import { ShieldX } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { AuditPage } from '@/pages/admin/Audit';
import { SettingsPage } from '@/pages/admin/Settings';
import { UsersPage } from '@/pages/admin/Users';
import { ForgotPasswordPage, LoginPage } from '@/pages/auth/Login';
import { ActionPage } from '@/pages/auth/ActionPage';
import { SetupPage } from '@/pages/auth/Setup';
import { ClientDetailPage, ClientsPage } from '@/pages/clients/Clients';
import { DeviceDetailPage, DevicesPage } from '@/pages/devices/Devices';
import { CommunicationsPage } from '@/pages/misc/Communications';
import { ProfilePage } from '@/pages/misc/Profile';
import { ReportsPage } from '@/pages/misc/Reports';
import { WarrantiesPage } from '@/pages/misc/Warranties';
import { QrDeviceRedirect, QrTicketRedirect } from '@/pages/public/QrRedirect';
import { QuoteDetailPage, QuotesPage } from '@/pages/quotes/Quotes';
import { NewTicketPage } from '@/pages/tickets/NewTicket';
import { TicketDetailPage } from '@/pages/tickets/TicketDetail';
import { TicketsPage } from '@/pages/tickets/TicketsPage';
import { WorkshopPage } from '@/pages/tickets/Workshop';

// El panel incluye la librería de gráficos: se carga bajo demanda.
const DashboardPage = lazy(() => import('@/pages/misc/Dashboard').then((m) => ({ default: m.DashboardPage })));

function FullPageLoading() {
  return (
    <div className="flex min-h-screen items-center justify-center">
      <Loading />
    </div>
  );
}

/** Raíz: restaura el scroll al navegar. */
function Root() {
  return (
    <>
      <ScrollRestoration />
      <Outlet />
    </>
  );
}

/** Zona del personal: exige sesión de un usuario interno. */
function StaffGuard() {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <FullPageLoading />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  return <StaffLayout />;
}

/** Comprueba permisos en la interfaz (las reglas de Firestore vuelven a validarlos en cada lectura y escritura). */
function Perm({ any, children }: { any: string[]; children: ReactNode }) {
  const { can } = useAuth();
  if (!can(...any)) return <Forbidden />;
  return <>{children}</>;
}

function Forbidden() {
  return (
    <EmptyState
      page
      icon={<ShieldX className="size-9" />}
      title="No tiene permiso para acceder a esta sección"
      description="Si lo necesita para su trabajo, solicite al administrador que revise su rol."
      action={
        <Link to="/">
          <Button>Ir al inicio</Button>
        </Link>
      }
    />
  );
}

function NotFound() {
  return (
    <div className="py-16">
      <EmptyState
        page
        title="Página no encontrada"
        description="La dirección no existe o el registro ha sido eliminado."
        action={
          <Link to="/">
            <Button>Volver al inicio</Button>
          </Link>
        }
      />
    </div>
  );
}

/** Página de inicio según el rol: panel, taller o listado de reparaciones. */
function StaffHome() {
  const { can } = useAuth();
  if (can('dashboard.view'))
    return (
      <Suspense fallback={<Loading />}>
        <DashboardPage />
      </Suspense>
    );
  if (can('tech.work')) return <Navigate to="/taller" replace />;
  return <Navigate to="/tickets" replace />;
}

const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      // ── Público ──
      { path: '/login', element: <LoginPage /> },
      { path: '/recuperar', element: <ForgotPasswordPage /> },
      { path: '/accion', element: <ActionPage /> },
      { path: '/instalacion', element: <SetupPage /> },
      { path: '/t/:number', element: <QrTicketRedirect /> },
      { path: '/d/:id', element: <QrDeviceRedirect /> },

      // ── Personal ──
      {
        path: '/',
        element: <StaffGuard />,
        children: [
          { index: true, element: <StaffHome /> },
          { path: 'taller', element: <Perm any={['tech.work']}><WorkshopPage /></Perm> },
          { path: 'tickets', element: <Perm any={['tickets.view']}><TicketsPage /></Perm> },
          { path: 'tickets/nuevo', element: <Perm any={['tickets.create']}><NewTicketPage /></Perm> },
          { path: 'tickets/:id', element: <Perm any={['tickets.view']}><TicketDetailPage /></Perm> },
          { path: 'clientes', element: <Perm any={['clients.view']}><ClientsPage /></Perm> },
          { path: 'clientes/:id', element: <Perm any={['clients.view']}><ClientDetailPage /></Perm> },
          { path: 'equipos', element: <Perm any={['devices.view']}><DevicesPage /></Perm> },
          { path: 'equipos/:id', element: <Perm any={['devices.view']}><DeviceDetailPage /></Perm> },
          { path: 'garantias', element: <Perm any={['tickets.view']}><WarrantiesPage /></Perm> },
          { path: 'presupuestos', element: <Perm any={['quotes.view']}><QuotesPage /></Perm> },
          { path: 'presupuestos/:id', element: <Perm any={['quotes.view']}><QuoteDetailPage /></Perm> },
          { path: 'comunicaciones', element: <Perm any={['communications.view']}><CommunicationsPage /></Perm> },
          { path: 'informes', element: <Perm any={['reports.view']}><ReportsPage /></Perm> },
          { path: 'admin/usuarios', element: <Perm any={['users.manage']}><UsersPage /></Perm> },
          { path: 'admin/configuracion', element: <Perm any={['settings.manage', 'templates.manage']}><SettingsPage /></Perm> },
          { path: 'admin/auditoria', element: <Perm any={['audit.view', 'backups.manage']}><AuditPage /></Perm> },
          { path: 'perfil', element: <ProfilePage /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
], {
  // Ruta base de la publicación (p. ej. /satgest en GitHub Pages).
  basename: import.meta.env.BASE_URL.replace(/\/+$/, '') || '/',
});

export function App() {
  return <RouterProvider router={router} />;
}
