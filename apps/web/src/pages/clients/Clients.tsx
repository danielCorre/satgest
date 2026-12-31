import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Pencil, Plus, Trash } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ClientFormModal, DeviceFormModal, type Client } from '@/components/forms';
import { useConfirm, useToast } from '@/components/feedback';
import { Badge, Button, Card, DataTable, DefinitionList, EmptyState, ErrorState, Loading, PageHeader, Pagination, SearchInput, Select, StatCard, Tabs } from '@/components/ui';
import { TicketsTable, type TicketRow } from '@/pages/tickets/TicketsTable';
import { api, download, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtMoney } from '@/lib/format';
import { useAction, useUrlFilters } from '@/lib/hooks';
import { QUOTE_STATUS, QUOTE_STATUS_TONE } from '@/lib/labels';

type ClientRow = Client & { openTickets: number; _count: { devices: number; tickets: number } };

export function ClientsPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { filters, setFilter } = useUrlFilters({ q: '', center: '', active: 'true', page: '1' });
  const [creating, setCreating] = useState(false);
  const toast = useToast();
  const params = { q: filters.q, center: filters.center, active: filters.active, page: filters.page, pageSize: 25, sort: 'name', dir: 'asc' };
  const centers = useQuery({ queryKey: ['clients', 'centers'], queryFn: () => api.get<string[]>('/clients/centers'), staleTime: 60_000 });
  const q = useQuery({ queryKey: ['clients', params], queryFn: () => api.get<Paged<ClientRow>>('/clients', params) });

  return (
    <>
      <PageHeader
        title="Clientes"
        subtitle="Personas de la Fundación que solicitan reparaciones"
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
          <SearchInput className="w-full sm:w-80" value={filters.q} onChange={(v) => setFilter({ q: v })} placeholder="Nombre, correo, centro o código…" />
          <Select className="w-56" value={filters.center} onChange={(e) => setFilter({ center: e.target.value })} placeholder="Todos los centros" options={(centers.data ?? []).map((c) => ({ value: c, label: c }))} />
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
                    <p className="text-xs text-slate-500">{r.email}</p>
                  </div>
                ),
              },
              { header: 'Centro o departamento', cell: (r) => r.center ?? '—' },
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
  stats: { openTickets: number; closedTickets: number; quotesPending: number };
}

type Tab = 'resumen' | 'equipos' | 'reparaciones' | 'presupuestos' | 'rgpd';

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
        subtitle={`${c.center ? `${c.center} · ` : ''}cliente desde ${fmtDate(c.createdAt)}`}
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
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatCard label="Reparaciones abiertas" value={c.stats.openTickets} tone="orange" />
        <StatCard label="Reparaciones cerradas" value={c.stats.closedTickets} tone="green" />
        <StatCard label="Presupuestos pendientes" value={c.stats.quotesPending} tone="orange" />
      </div>
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'resumen', label: 'Datos' },
          { value: 'equipos', label: 'Equipos', count: c.devices.length },
          { value: 'reparaciones', label: 'Reparaciones', count: c.stats.openTickets + c.stats.closedTickets },
          { value: 'presupuestos', label: 'Presupuestos', hidden: !can('quotes.view') },
          { value: 'rgpd', label: 'Protección de datos', hidden: !can('clients.delete') },
        ]}
      />
      {tab === 'resumen' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Datos" className="lg:col-span-2">
            <DefinitionList
              items={[
                ['Nombre y apellidos', c.name],
                ['Correo electrónico', c.email && <a className="link" href={`mailto:${c.email}`}>{c.email}</a>],
                ['Centro o departamento', c.center],
                ['Sede del servicio técnico', c.branch?.name],
              ]}
            />
          </Card>
          <Card title="Observaciones internas">
            <p className="text-sm whitespace-pre-line text-slate-700">{c.notes || <span className="text-slate-400">Sin observaciones</span>}</p>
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
        <p className="mb-3 text-sm text-slate-600">Descarga en formato JSON todos los datos del cliente: equipos, reparaciones, presupuestos, garantías y avisos enviados. La descarga queda registrada en la auditoría.</p>
        <Button icon={<Download className="size-4" />} onClick={() => download(`/clients/${c.id}/data-export`).catch(toast.error)}>
          Exportar datos
        </Button>
      </Card>
      <Card title="Derecho de supresión (anonimizar)">
        <p className="mb-3 text-sm text-slate-600">
          Elimina el nombre, el correo, el centro, las firmas y los códigos de acceso a sus equipos. El historial técnico de las reparaciones se conserva sin datos identificativos.
        </p>
        <Button
          variant="danger"
          disabled={!!c.anonymizedAt}
          loading={anonymize.isPending}
          onClick={async () => {
            const r = await confirm({ title: 'Anonimizar cliente', message: 'Esta acción es irreversible. Se borrarán el nombre, el correo, el centro, las firmas, los documentos adjuntos y los códigos de acceso. ¿Desea continuar?', danger: true, confirmLabel: 'Anonimizar' });
            if (r.confirmed) anonymize.mutate();
          }}
        >
          Anonimizar cliente
        </Button>
      </Card>
      <Card title="Eliminar cliente">
        <p className="mb-3 text-sm text-slate-600">Solo es posible si el cliente no tiene reparaciones ni presupuestos. En otro caso, desactívelo o anonimícelo.</p>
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
