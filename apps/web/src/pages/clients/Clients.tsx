import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, KeyRound, Pencil, Plus, ShieldCheck, Trash } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ClientFormModal, DeviceFormModal, type Client } from '@/components/forms';
import { useConfirm, useToast } from '@/components/feedback';
import { Alert, Badge, Button, Card, DataTable, DefinitionList, EmptyState, ErrorState, Input, Loading, Modal, PageHeader, Pagination, SearchInput, Select, StatCard, Tabs } from '@/components/ui';
import { TicketsTable, type TicketRow } from '@/pages/tickets/TicketsTable';
import { api, download, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMoney } from '@/lib/format';
import { useAction, useUrlFilters } from '@/lib/hooks';
import { CLIENT_TYPE, CONTACT_CHANNEL, INVOICE_STATUS, INVOICE_STATUS_TONE, PAYMENT_STATUS, PAYMENT_STATUS_TONE, QUOTE_STATUS, QUOTE_STATUS_TONE } from '@/lib/labels';

type ClientRow = Client & { openTickets: number; _count: { devices: number; tickets: number } };

export function ClientsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { filters, setFilter } = useUrlFilters({ q: '', type: '', active: 'true', page: '1' });
  const [creating, setCreating] = useState(false);
  const toast = useToast();
  const params = { q: filters.q, type: filters.type, active: filters.active, page: filters.page, pageSize: 25, sort: 'name', dir: 'asc' };
  const q = useQuery({ queryKey: ['clients', params], queryFn: () => api.get<Paged<ClientRow>>('/clients', params) });

  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle="Particulares y empresas"
        actions={
          <>
            <Button icon={<FileSpreadsheet className="size-4" />} onClick={() => download('/clients', { ...params, export: 'xlsx' }).catch(toast.error)}>
              Excel
            </Button>
            <Button icon={<Download className="size-4" />} onClick={() => download('/clients', { ...params, export: 'csv' }).catch(toast.error)}>
              CSV
            </Button>
            {can('clients.create') && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                Nuevo cliente
              </Button>
            )}
          </>
        }
      />
      <div className="card">
        <div className="flex flex-wrap gap-2 border-b border-slate-100 p-3">
          <SearchInput className="w-full sm:w-80" value={filters.q} onChange={(v) => setFilter({ q: v })} placeholder="Nombre, teléfono, email, NIF o código…" />
          <Select className="w-40" value={filters.type} onChange={(e) => setFilter({ type: e.target.value })} placeholder="Todos los tipos" options={Object.entries(CLIENT_TYPE).map(([value, label]) => ({ value, label }))} />
          <Select
            className="w-36"
            value={filters.active}
            onChange={(e) => setFilter({ active: e.target.value })}
            options={[
              { value: 'true', label: 'Activos' },
              { value: 'false', label: 'Inactivos' },
              { value: 'all', label: 'Todos' },
            ]}
          />
        </div>
        {q.isError ? (
          <ErrorState error={q.error} retry={q.refetch} />
        ) : (
          <DataTable
            rows={q.data?.items}
            loading={q.isLoading}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/clientes/${r.id}`)}
            empty={<EmptyState title="No hay clientes que coincidan" />}
            columns={[
              { header: 'Código', cell: (r) => <span className="font-mono text-xs text-slate-500">{r.code}</span> },
              {
                header: 'Cliente',
                cell: (r) => (
                  <div>
                    <p className="font-medium text-slate-900">{r.name}</p>
                    <p className="text-xs text-slate-500">
                      {CLIENT_TYPE[r.type]}
                      {r.contactPerson && ` · ${r.contactPerson}`}
                    </p>
                  </div>
                ),
              },
              { header: 'NIF', cell: (r) => r.taxId ?? '—' },
              {
                header: 'Contacto',
                cell: (r) => (
                  <div className="text-xs">
                    <p>{r.phone ?? '—'}</p>
                    <p className="text-slate-500">{r.email}</p>
                  </div>
                ),
              },
              { header: 'Población', cell: (r) => r.city ?? '—' },
              { header: 'Equipos', align: 'center', cell: (r) => r._count.devices },
              { header: 'Abiertos', align: 'center', cell: (r) => (r.openTickets ? <Badge tone="orange">{r.openTickets}</Badge> : <span className="text-slate-400">0</span>) },
              { header: 'Alta', cell: (r) => fmtDate(r.createdAt) },
            ]}
          />
        )}
        {q.data && <Pagination page={q.data.page} pages={q.data.pages} total={q.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
      <ClientFormModal open={creating} onClose={() => setCreating(false)} onSaved={(c) => navigate(`/clientes/${c.id}`)} />
    </>
  );
}

interface ClientDetail extends Client {
  branch: { id: string; name: string } | null;
  devices: { id: string; brand: string; model: string; serialNumber: string | null; inventoryNumber: string | null; active: boolean; category: { name: string }; _count: { tickets: number }; createdAt: string }[];
  users: { id: string; email: string; name: string; active: boolean; lastLoginAt: string | null; activated: boolean; createdAt: string }[];
  stats: { openTickets: number; closedTickets: number; totalInvoiced: number; pendingAmount: number; quotesPending: number };
}

type Tab = 'resumen' | 'equipos' | 'reparaciones' | 'presupuestos' | 'facturas' | 'portal' | 'rgpd';

export function ClientDetailPage() {
  const { id = '' } = useParams();
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('resumen');
  const [editing, setEditing] = useState(false);
  const [addingDevice, setAddingDevice] = useState(false);
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['client', id], queryFn: () => api.get<ClientDetail>(`/clients/${id}`) });

  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} retry={q.refetch} />;
  const c = q.data!;
  const anonymized = !!c.anonymizedAt;

  return (
    <>
      <PageHeader
        back={
          <Link to="/clientes" className="mb-1 inline-block text-xs link">
            ← Clientes
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {c.name} <span className="font-mono text-sm font-normal text-slate-400">{c.code}</span>
            {!c.active && <Badge>Inactivo</Badge>}
            {anonymized && <Badge tone="red">Anonimizado</Badge>}
          </span>
        }
        subtitle={`${CLIENT_TYPE[c.type]}${c.taxId ? ` · ${c.taxId}` : ''} · cliente desde ${fmtDate(c.createdAt)}`}
        actions={
          !anonymized && (
            <>
              {can('clients.update') && (
                <Button icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
                  Editar
                </Button>
              )}
              {can('tickets.create') && (
                <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => navigate(`/tickets/nuevo?cliente=${c.id}`)}>
                  Nueva reparación
                </Button>
              )}
            </>
          )
        }
      />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label="Reparaciones abiertas" value={c.stats.openTickets} tone="orange" />
        <StatCard label="Reparaciones cerradas" value={c.stats.closedTickets} tone="green" />
        <StatCard label="Presupuestos pendientes" value={c.stats.quotesPending} tone="orange" />
        {can('invoices.view') && <StatCard label="Total facturado" value={fmtMoney(c.stats.totalInvoiced)} tone="navy" />}
        {can('invoices.view') && <StatCard label="Pendiente de cobro" value={fmtMoney(c.stats.pendingAmount)} tone={c.stats.pendingAmount > 0 ? 'red' : 'gray'} />}
      </div>
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'resumen', label: 'Datos' },
          { value: 'equipos', label: 'Equipos', count: c.devices.length },
          { value: 'reparaciones', label: 'Reparaciones', count: c.stats.openTickets + c.stats.closedTickets },
          { value: 'presupuestos', label: 'Presupuestos', hidden: !can('quotes.view') },
          { value: 'facturas', label: 'Facturas', hidden: !can('invoices.view') },
          { value: 'portal', label: 'Acceso al portal', hidden: !can('clients.portal') },
          { value: 'rgpd', label: 'Protección de datos', hidden: !can('clients.delete') },
        ]}
      />
      {tab === 'resumen' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Datos de contacto" className="lg:col-span-2">
            <DefinitionList
              items={[
                ['Nombre / razón social', c.name],
                ['Nombre comercial', c.tradeName],
                ['DNI / NIE / CIF', c.taxId],
                ['Persona de contacto', c.contactPerson],
                ['Teléfono', c.phone && <a className="link" href={`tel:${c.phone}`}>{c.phone}</a>],
                ['Teléfono 2', c.phone2],
                ['Correo electrónico', c.email && <a className="link" href={`mailto:${c.email}`}>{c.email}</a>],
                ['Avisos por', CONTACT_CHANNEL[c.preferredChannel]],
                ['Dirección', [c.address, [c.postalCode, c.city].filter(Boolean).join(' '), c.province, c.country].filter(Boolean).join(', ')],
                ['Sucursal', c.branch?.name],
              ]}
            />
          </Card>
          <Card title="Observaciones y consentimientos">
            <p className="text-sm whitespace-pre-line text-slate-700">{c.notes || <span className="text-slate-400">Sin observaciones</span>}</p>
            <div className="mt-4 space-y-1 border-t border-slate-100 pt-3 text-sm">
              <p className="flex items-center gap-1.5">
                <ShieldCheck className={`size-4 ${c.privacyAcceptedAt ? 'text-emerald-600' : 'text-slate-300'}`} />
                {c.privacyAcceptedAt ? `Política de privacidad aceptada el ${fmtDate(c.privacyAcceptedAt)}` : 'Sin aceptación de la política de privacidad registrada'}
              </p>
              <p className="text-slate-600">Comunicaciones comerciales: {c.marketingConsent ? 'sí' : 'no'}</p>
            </div>
          </Card>
        </div>
      )}
      {tab === 'equipos' && (
        <Card
          title="Equipos del cliente"
          bodyClassName="p-0"
          actions={
            can('devices.create') &&
            !anonymized && (
              <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setAddingDevice(true)}>
                Registrar equipo
              </Button>
            )
          }
        >
          <DataTable
            rows={c.devices}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/equipos/${r.id}`)}
            empty={<EmptyState title="El cliente no tiene equipos registrados" />}
            columns={[
              { header: 'Tipo', cell: (r) => r.category.name },
              { header: 'Marca y modelo', cell: (r) => <span className="font-medium">{`${r.brand} ${r.model}`}</span> },
              { header: 'Nº serie', cell: (r) => r.serialNumber ?? '—' },
              { header: 'Inventario', cell: (r) => r.inventoryNumber ?? '—' },
              { header: 'Intervenciones', align: 'center', cell: (r) => r._count.tickets },
              { header: 'Alta', cell: (r) => fmtDate(r.createdAt) },
            ]}
          />
        </Card>
      )}
      {tab === 'reparaciones' && <ClientTickets clientId={c.id} />}
      {tab === 'presupuestos' && <ClientQuotes clientId={c.id} />}
      {tab === 'facturas' && <ClientInvoices clientId={c.id} />}
      {tab === 'portal' && <PortalAccess client={c} />}
      {tab === 'rgpd' && <GdprPanel client={c} />}
      <ClientFormModal open={editing} onClose={() => setEditing(false)} client={c} />
      <DeviceFormModal open={addingDevice} onClose={() => setAddingDevice(false)} clientId={c.id} />
    </>
  );
}

function ClientTickets({ clientId }: { clientId: string }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['tickets', { clientId, page }], queryFn: () => api.get<Paged<TicketRow>>('/tickets', { clientId, page, pageSize: 20 }) });
  return (
    <div className="card">
      <TicketsTable rows={q.data?.items} loading={q.isLoading} hideClient />
      {q.data && <Pagination page={q.data.page} pages={q.data.pages} total={q.data.total} onPage={setPage} />}
    </div>
  );
}

interface QuoteRow {
  id: string;
  number: string;
  status: string;
  issueDate: string;
  validUntil: string;
  total: number;
  ticket: { id: string; number: string } | null;
}
function ClientQuotes({ clientId }: { clientId: string }) {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['quotes', { clientId }], queryFn: () => api.get<Paged<QuoteRow>>('/quotes', { clientId, pageSize: 100 }) });
  return (
    <div className="card">
      <DataTable
        rows={q.data?.items}
        loading={q.isLoading}
        rowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/presupuestos/${r.id}`)}
        empty={<EmptyState title="Sin presupuestos" />}
        columns={[
          { header: 'Nº', cell: (r) => <span className="font-medium">{r.number}</span> },
          { header: 'Reparación', cell: (r) => r.ticket?.number ?? '—' },
          { header: 'Fecha', cell: (r) => fmtDate(r.issueDate) },
          { header: 'Validez', cell: (r) => fmtDate(r.validUntil) },
          { header: 'Total', align: 'right', cell: (r) => fmtMoney(r.total) },
          { header: 'Estado', cell: (r) => <Badge tone={QUOTE_STATUS_TONE[r.status]}>{QUOTE_STATUS[r.status]}</Badge> },
        ]}
      />
    </div>
  );
}

interface InvoiceRow {
  id: string;
  number: string | null;
  status: string;
  paymentStatus: string;
  issueDate: string | null;
  total: number;
  paidAmount: number;
}
function ClientInvoices({ clientId }: { clientId: string }) {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['invoices', { clientId }], queryFn: () => api.get<Paged<InvoiceRow>>('/invoices', { clientId, pageSize: 100 }) });
  return (
    <div className="card">
      <DataTable
        rows={q.data?.items}
        loading={q.isLoading}
        rowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/facturas/${r.id}`)}
        empty={<EmptyState title="Sin facturas" />}
        columns={[
          { header: 'Nº', cell: (r) => <span className="font-medium">{r.number ?? 'Borrador'}</span> },
          { header: 'Fecha', cell: (r) => fmtDate(r.issueDate) },
          { header: 'Total', align: 'right', cell: (r) => fmtMoney(r.total) },
          { header: 'Cobrado', align: 'right', cell: (r) => fmtMoney(r.paidAmount) },
          { header: 'Estado', cell: (r) => <Badge tone={INVOICE_STATUS_TONE[r.status]}>{INVOICE_STATUS[r.status]}</Badge> },
          { header: 'Cobro', cell: (r) => (r.status !== 'EMITIDA' ? '—' : r.total < 0 ? <Badge tone="violet">Abono</Badge> : <Badge tone={PAYMENT_STATUS_TONE[r.paymentStatus]}>{PAYMENT_STATUS[r.paymentStatus]}</Badge>) },
        ]}
      />
    </div>
  );
}

function PortalAccess({ client: c }: { client: ClientDetail }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState(c.email ?? '');
  const [name, setName] = useState(c.contactPerson ?? c.name);
  const [link, setLink] = useState<string | null>(null);
  const confirm = useConfirm();
  const create = useAction(() => api.post<{ activationLink: string }>(`/clients/${c.id}/portal-users`, { email, name }), {
    success: 'Acceso creado. Se ha enviado la invitación por correo.',
    invalidate: [['client', c.id]],
    onSuccess: (r) => {
      setOpen(false);
      setLink(r.activationLink);
    },
  });
  const resend = useAction((userId: string) => api.post<{ activationLink: string }>(`/clients/${c.id}/portal-users/${userId}/resend`), {
    success: 'Enlace generado y enviado por correo',
    onSuccess: (r) => setLink(r.activationLink),
  });
  const toggle = useAction(({ userId, active }: { userId: string; active: boolean }) => api.patch(`/clients/${c.id}/portal-users/${userId}`, { active }), {
    success: 'Acceso actualizado',
    invalidate: [['client', c.id]],
  });

  return (
    <Card
      title="Usuarios del área de clientes"
      actions={
        !c.anonymizedAt && (
          <Button size="sm" variant="primary" icon={<KeyRound className="size-4" />} onClick={() => setOpen(true)}>
            Dar acceso al portal
          </Button>
        )
      }
    >
      <p className="mb-3 text-sm text-slate-600">
        Con acceso al portal, el cliente puede consultar sus reparaciones, aprobar presupuestos, descargar facturas y enviar mensajes. Recibirá un correo para crear su contraseña (enlace válido 7 días).
      </p>
      {link && (
        <Alert tone="blue" className="mb-3" title="Enlace de activación / restablecimiento">
          <p className="text-xs">Si el correo no está configurado, puede facilitar este enlace al cliente por otra vía segura:</p>
          <code className="mt-1 block rounded bg-white px-2 py-1 text-xs break-all">{link}</code>
        </Alert>
      )}
      <DataTable
        rows={c.users}
        rowKey={(r) => r.id}
        empty={<EmptyState title="El cliente no tiene acceso al portal" />}
        columns={[
          { header: 'Nombre', cell: (r) => r.name },
          { header: 'Correo', cell: (r) => r.email },
          { header: 'Estado', cell: (r) => (!r.active ? <Badge>Desactivado</Badge> : r.activated ? <Badge tone="green">Activo</Badge> : <Badge tone="orange">Pendiente de activar</Badge>) },
          { header: 'Último acceso', cell: (r) => fmtDateTime(r.lastLoginAt) },
          {
            header: '',
            align: 'right',
            cell: (r) => (
              <div className="flex justify-end gap-1">
                <Button size="sm" onClick={() => resend.mutate(r.id)} loading={resend.isPending && resend.variables === r.id}>
                  {r.activated ? 'Enviar restablecimiento' : 'Reenviar invitación'}
                </Button>
                <Button
                  size="sm"
                  variant={r.active ? 'danger' : 'secondary'}
                  onClick={async () => {
                    if (r.active && !(await confirm({ title: 'Desactivar acceso', message: `${r.email} no podrá entrar en el portal.`, danger: true })).confirmed) return;
                    toggle.mutate({ userId: r.id, active: !r.active });
                  }}
                >
                  {r.active ? 'Desactivar' : 'Activar'}
                </Button>
              </div>
            ),
          },
        ]}
      />
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Dar acceso al portal"
        size="sm"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancelar</Button>
            <Button variant="primary" loading={create.isPending} onClick={() => create.mutate()}>
              Crear acceso y enviar invitación
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input label="Nombre de la persona" required value={name} onChange={(e) => setName(e.target.value)} error={create.fieldErrors.name} />
          <Input label="Correo electrónico (usuario)" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} error={create.fieldErrors.email} />
        </div>
      </Modal>
    </Card>
  );
}

function GdprPanel({ client: c }: { client: ClientDetail }) {
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const anonymize = useAction(() => api.post(`/clients/${c.id}/anonymize`, { confirm: true }), { success: 'Datos personales eliminados', invalidate: [['client', c.id], ['clients']] });
  const remove = useAction(() => api.del(`/clients/${c.id}`), {
    success: 'Cliente eliminado',
    invalidate: [['clients']],
    onSuccess: () => navigate('/clientes'),
  });
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Derecho de acceso y portabilidad">
        <p className="mb-3 text-sm text-slate-600">Descarga en formato JSON todos los datos del cliente: equipos, reparaciones, presupuestos, facturas, garantías y comunicaciones. La descarga queda registrada en la auditoría.</p>
        <Button icon={<Download className="size-4" />} onClick={() => download(`/clients/${c.id}/data-export`).catch(toast.error)}>
          Exportar datos
        </Button>
      </Card>
      <Card title="Derecho de supresión (anonimizar)">
        <p className="mb-3 text-sm text-slate-600">
          Elimina nombre, NIF, contacto y dirección, los accesos al portal, los mensajes del cliente y los códigos de acceso a sus equipos. Las facturas emitidas se conservan con sus datos fiscales por obligación legal.
        </p>
        <Button
          variant="danger"
          disabled={!!c.anonymizedAt}
          loading={anonymize.isPending}
          onClick={async () => {
            const r = await confirm({ title: 'Anonimizar cliente', message: 'Esta acción es irreversible. Se borrarán los datos de contacto, las firmas, los documentos adjuntos, los códigos de acceso y el acceso al portal. Las facturas conservan los datos fiscales que exige la ley. ¿Desea continuar?', danger: true, confirmLabel: 'Anonimizar' });
            if (r.confirmed) anonymize.mutate();
          }}
        >
          Anonimizar cliente
        </Button>
      </Card>
      <Card title="Eliminar cliente">
        <p className="mb-3 text-sm text-slate-600">Solo es posible si el cliente no tiene reparaciones, presupuestos ni facturas. En otro caso, desactívelo o anonimícelo.</p>
        <Button
          variant="danger"
          icon={<Trash className="size-4" />}
          loading={remove.isPending}
          onClick={async () => {
            if ((await confirm({ title: 'Eliminar cliente', message: `Se eliminará ${c.name} y sus equipos.`, danger: true, confirmLabel: 'Eliminar' })).confirmed) remove.mutate();
          }}
        >
          Eliminar
        </Button>
      </Card>
    </div>
  );
}
