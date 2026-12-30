import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, Link, Navigate, Outlet, RouterProvider, ScrollRestoration, useLocation, useParams } from 'react-router';
import { Button, EmptyState, Loading } from '@/components/ui';
import { PortalLayout } from '@/layouts/PortalLayout';
import { StaffLayout } from '@/layouts/StaffLayout';
import { ShieldX } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { AuditPage } from '@/pages/admin/Audit';
import { SettingsPage } from '@/pages/admin/Settings';
import { UsersPage } from '@/pages/admin/Users';
import { ForgotPasswordPage, LoginPage } from '@/pages/auth/Login';
import { TokenPage } from '@/pages/auth/TokenPage';
import { ClientDetailPage, ClientsPage } from '@/pages/clients/Clients';
import { DeviceDetailPage, DevicesPage } from '@/pages/devices/Devices';
import { InventoryPage, ProductDetailPage } from '@/pages/inventory/Inventory';
import { InvoiceDetailPage, InvoicesPage } from '@/pages/invoices/Invoices';
import { AgendaPage } from '@/pages/misc/Agenda';
import { CommunicationsPage } from '@/pages/misc/Communications';
import { ProfilePage } from '@/pages/misc/Profile';
import { ReportsPage } from '@/pages/misc/Reports';
import { WarrantiesPage } from '@/pages/misc/Warranties';
import { PortalDevices, PortalHome, PortalInvoices, PortalQuotes, PortalTicketDetail, PortalTickets } from '@/pages/portal/Portal';
import { QrDeviceRedirect, QrTicketRedirect, TrackingPage } from '@/pages/public/Tracking';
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
  if (user.role === 'CLIENTE') return <Navigate to="/portal" replace />;
  return <StaffLayout />;
}

/** Portal del cliente: exige sesión de un usuario con rol cliente. */
function ClientGuard() {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <FullPageLoading />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  if (user.role !== 'CLIENTE') return <Navigate to="/" replace />;
  return <PortalLayout />;
}

/** Comprueba permisos en la interfaz (la API vuelve a validarlos en cada petición). */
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

function RedirectWithParam({ to }: { to: (id: string) => string }) {
  const { id = '' } = useParams();
  return <Navigate to={to(id)} replace />;
}

const router = createBrowserRouter([
  {
    element: <Root />,
    children: [
      // ── Público ──
      { path: '/login', element: <LoginPage /> },
      { path: '/recuperar', element: <ForgotPasswordPage /> },
      { path: '/activar/:token', element: <TokenPage mode="activar" /> },
      { path: '/restablecer/:token', element: <TokenPage mode="restablecer" /> },
      { path: '/seguimiento', element: <TrackingPage /> },
      { path: '/t/:number', element: <QrTicketRedirect /> },
      { path: '/d/:id', element: <QrDeviceRedirect /> },

      // ── Portal del cliente ──
      {
        path: '/portal',
        element: <ClientGuard />,
        children: [
          { index: true, element: <PortalHome /> },
          { path: 'reparaciones', element: <PortalTickets /> },
          { path: 'reparaciones/:id', element: <PortalTicketDetail /> },
          { path: 'tickets/:id', element: <RedirectWithParam to={(id) => `/portal/reparaciones/${id}`} /> },
          { path: 'presupuestos', element: <PortalQuotes /> },
          { path: 'facturas', element: <PortalInvoices /> },
          { path: 'equipos', element: <PortalDevices /> },
          { path: 'perfil', element: <ProfilePage /> },
          { path: '*', element: <NotFound /> },
        ],
      },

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
          { path: 'agenda', element: <Perm any={['appointments.view']}><AgendaPage /></Perm> },
          { path: 'clientes', element: <Perm any={['clients.view']}><ClientsPage /></Perm> },
          { path: 'clientes/:id', element: <Perm any={['clients.view']}><ClientDetailPage /></Perm> },
          { path: 'equipos', element: <Perm any={['devices.view']}><DevicesPage /></Perm> },
          { path: 'equipos/:id', element: <Perm any={['devices.view']}><DeviceDetailPage /></Perm> },
          { path: 'garantias', element: <Perm any={['tickets.view']}><WarrantiesPage /></Perm> },
          { path: 'presupuestos', element: <Perm any={['quotes.view']}><QuotesPage /></Perm> },
          { path: 'presupuestos/:id', element: <Perm any={['quotes.view']}><QuoteDetailPage /></Perm> },
          { path: 'facturas', element: <Perm any={['invoices.view']}><InvoicesPage /></Perm> },
          { path: 'facturas/:id', element: <Perm any={['invoices.view']}><InvoiceDetailPage /></Perm> },
          { path: 'inventario', element: <Perm any={['inventory.view']}><InventoryPage /></Perm> },
          { path: 'inventario/productos/:id', element: <Perm any={['inventory.view']}><ProductDetailPage /></Perm> },
          { path: 'inventario/solicitudes', element: <Navigate to="/inventario?tab=solicitudes" replace /> },
          { path: 'comunicaciones', element: <Perm any={['communications.view']}><CommunicationsPage /></Perm> },
          { path: 'informes', element: <Perm any={['reports.view', 'dashboard.financial']}><ReportsPage /></Perm> },
          { path: 'admin/usuarios', element: <Perm any={['users.manage']}><UsersPage /></Perm> },
          { path: 'admin/configuracion', element: <Perm any={['settings.manage', 'templates.manage']}><SettingsPage /></Perm> },
          { path: 'admin/auditoria', element: <Perm any={['audit.view', 'backups.manage']}><AuditPage /></Perm> },
          { path: 'perfil', element: <ProfilePage /> },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
]);

export function App() {
  return <RouterProvider router={router} />;
}
