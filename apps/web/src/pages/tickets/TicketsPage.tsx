import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Clock, Download, FileSpreadsheet, Kanban, List, Plus } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { Badge, Button, Checkbox, ErrorState, Loading, PageHeader, Pagination, SearchInput, Select } from '@/components/ui';
import { useToast } from '@/components/feedback';
import { api, download, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate } from '@/lib/format';
import { useUrlFilters } from '@/lib/hooks';
import { INCIDENT, PRIORITY, PRIORITY_TONE, TICKET_STATUS, TICKET_STATUS_ORDER, TICKET_STATUS_TONE, type TicketStatus } from '@/lib/labels';
import { toOptions, useBranches, useCategories, useTechnicians } from '@/lib/queries';
import { TicketsTable, type TicketRow } from './TicketsTable';

const DEFAULTS = {
  view: 'lista',
  q: '',
  status: '',
  open: 'true',
  priority: '',
  techId: '',
  branchId: '',
  categoryId: '',
  from: '',
  to: '',
  overdue: '',
  warranty: '',
  intakeLinkId: '',
  sort: 'receivedAt',
  dir: 'desc',
  page: '1',
};

export function TicketsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const { filters: f, setFilter } = useUrlFilters(DEFAULTS);
  const techs = useTechnicians();
  const branches = useBranches();
  const cats = useCategories();
  const isBoard = f.view === 'tablero';

  const params = {
    q: f.q,
    status: f.status,
    open: f.status ? undefined : f.open === 'all' ? undefined : f.open,
    priority: f.priority,
    techId: f.techId,
    branchId: f.branchId,
    categoryId: f.categoryId,
    from: f.from,
    to: f.to,
    overdue: f.overdue,
    warranty: f.warranty,
    intakeLinkId: f.intakeLinkId,
    sort: f.sort,
    dir: f.dir,
    page: f.page,
    pageSize: 25,
  };
  const list = useQuery({ queryKey: ['tickets', params], queryFn: () => api.get<Paged<TicketRow>>('/tickets', params), enabled: !isBoard });

  return (
    <>
      <PageHeader
        title="Reparaciones"
        subtitle="Tickets de servicio técnico"
        actions={
          <>
            <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5">
              <button className={clsx('inline-flex items-center gap-1 rounded px-2.5 py-1 text-sm', !isBoard ? 'bg-brand-900 text-white' : 'text-slate-600')} onClick={() => setFilter({ view: 'lista' })}>
                <List className="size-4" /> Lista
              </button>
              <button className={clsx('inline-flex items-center gap-1 rounded px-2.5 py-1 text-sm', isBoard ? 'bg-brand-900 text-white' : 'text-slate-600')} onClick={() => setFilter({ view: 'tablero' })}>
                <Kanban className="size-4" /> Tablero
              </button>
            </div>
            {!isBoard && (
              <>
                <Button icon={<FileSpreadsheet className="size-4" />} onClick={() => download('/tickets', { ...params, export: 'xlsx' }).catch(toast.error)}>
                  Excel
                </Button>
                <Button icon={<Download className="size-4" />} onClick={() => download('/tickets', { ...params, export: 'csv' }).catch(toast.error)}>
                  CSV
                </Button>
              </>
            )}
            {can('tickets.create') && (
              <Link to="/tickets/nuevo">
                <Button variant="primary" icon={<Plus className="size-4" />}>
                  Nueva reparación
                </Button>
              </Link>
            )}
          </>
        }
      />
      <div className="card mb-4 p-3">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <SearchInput className="lg:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Nº, cliente, teléfono, NIF, nº de serie, avería…" />
          {!isBoard && (
            <Select
              value={f.status}
              onChange={(e) => setFilter({ status: e.target.value })}
              placeholder="Todos los estados"
              options={[
                ...(f.status.includes(',') ? [{ value: f.status, label: f.status.split(',').map((s) => TICKET_STATUS[s as TicketStatus] ?? s).join(' / ') }] : []),
                ...TICKET_STATUS_ORDER.map((s) => ({ value: s, label: TICKET_STATUS[s] })),
              ]}
            />
          )}
          {!isBoard && !f.status && (
            <Select
              value={f.open}
              onChange={(e) => setFilter({ open: e.target.value })}
              options={[
                { value: 'true', label: 'Abiertas' },
                { value: 'false', label: 'Cerradas' },
                { value: 'all', label: 'Abiertas y cerradas' },
              ]}
            />
          )}
          <Select
            value={f.techId}
            onChange={(e) => setFilter({ techId: e.target.value })}
            placeholder="Todos los técnicos"
            options={[{ value: 'me', label: 'Asignadas a mí' }, { value: 'none', label: 'Sin asignar' }, ...toOptions(techs.data)]}
          />
          {(branches.data?.length ?? 0) > 1 && <Select value={f.branchId} onChange={(e) => setFilter({ branchId: e.target.value })} placeholder="Todas las sucursales" options={toOptions(branches.data)} />}
          {!isBoard && (
            <>
              <Select value={f.priority} onChange={(e) => setFilter({ priority: e.target.value })} placeholder="Cualquier prioridad" options={Object.entries(PRIORITY).map(([value, label]) => ({ value, label }))} />
              <Select value={f.categoryId} onChange={(e) => setFilter({ categoryId: e.target.value })} placeholder="Todos los tipos de equipo" options={toOptions(cats.data)} />
              <input type="date" className="input" value={f.from} onChange={(e) => setFilter({ from: e.target.value })} title="Entrada desde" aria-label="Entrada desde" />
              <input type="date" className="input" value={f.to} onChange={(e) => setFilter({ to: e.target.value })} title="Entrada hasta" aria-label="Entrada hasta" />
              <Select
                value={`${f.sort}:${f.dir}`}
                onChange={(e) => {
                  const [sort, dir] = e.target.value.split(':');
                  setFilter({ sort, dir });
                }}
                options={[
                  { value: 'receivedAt:desc', label: 'Más recientes primero' },
                  { value: 'receivedAt:asc', label: 'Más antiguas primero' },
                  { value: 'estimatedDate:asc', label: 'Fecha prevista' },
                  { value: 'priority:desc', label: 'Prioridad' },
                  { value: 'updatedAt:desc', label: 'Última actividad' },
                ]}
              />
              <div className="flex items-center gap-4 lg:col-span-2">
                <Checkbox label="Solo con retraso" checked={f.overdue === 'true'} onChange={(e) => setFilter({ overdue: e.target.checked ? 'true' : '' })} />
                <Checkbox label="Solo garantías" checked={f.warranty === 'true'} onChange={(e) => setFilter({ warranty: e.target.checked ? 'true' : '' })} />
                <Checkbox
                  label={f.intakeLinkId && f.intakeLinkId !== 'any' ? 'Solo de un enlace de entrada' : 'Solo del formulario web'}
                  checked={!!f.intakeLinkId}
                  onChange={(e) => setFilter({ intakeLinkId: e.target.checked ? 'any' : '' })}
                />
              </div>
            </>
          )}
        </div>
      </div>
      {isBoard ? (
        <Board q={f.q} techId={f.techId} branchId={f.branchId} />
      ) : (
        <div className="card">
          {list.isError ? <ErrorState error={list.error} retry={list.refetch} /> : <TicketsTable rows={list.data?.items} loading={list.isLoading} />}
          {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
        </div>
      )}
    </>
  );
}

interface BoardColumn {
  status: TicketStatus;
  label: string;
  items: TicketRow[];
}

function Board({ q, techId, branchId }: { q: string; techId: string; branchId: string }) {
  const navigate = useNavigate();
  const board = useQuery({ queryKey: ['tickets', 'board', { q, techId, branchId }], queryFn: () => api.get<BoardColumn[]>('/tickets/board', { q, techId, branchId }), refetchInterval: 60_000 });
  if (board.isLoading) return <Loading />;
  if (board.isError) return <ErrorState error={board.error} retry={board.refetch} />;
  const cols = board.data!.filter((c) => c.items.length > 0 || !['RECIBIDO', 'NO_REPARABLE', 'CANCELADO'].includes(c.status));
  return (
    <div className="flex gap-3 overflow-x-auto pb-4">
      {cols.map((c) => (
        <div key={c.status} className="flex w-72 shrink-0 flex-col rounded-lg bg-slate-200/60">
          <div className="flex items-center justify-between px-3 py-2">
            <Badge tone={TICKET_STATUS_TONE[c.status]}>{c.label}</Badge>
            <span className="text-xs font-semibold text-slate-500">{c.items.length}</span>
          </div>
          <div className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto px-2 pb-2">
            {c.items.map((t) => (
              <button
                key={t.id}
                onClick={() => navigate(`/tickets/${t.id}`)}
                className={clsx('rounded-md border bg-white p-2.5 text-left shadow-xs hover:border-action-300', t.priority === 'CRITICA' ? 'border-l-4 border-l-red-500' : t.priority === 'ALTA' ? 'border-l-4 border-l-amber-400' : 'border-slate-200')}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-action-700">{t.number}</span>
                  {t.priority !== 'NORMAL' && <Badge tone={PRIORITY_TONE[t.priority]}>{PRIORITY[t.priority]}</Badge>}
                </div>
                <p className="mt-1 truncate text-sm font-medium">{t.client.name}</p>
                <p className="truncate text-xs text-slate-500">
                  {t.device.category.name} · {t.device.brand} {t.device.model}
                </p>
                <p className="mt-0.5 truncate text-xs text-slate-400">{INCIDENT[t.incidentType]}</p>
                <div className="mt-2 flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-1 text-slate-600">
                    {t.assignedTech ? (
                      <>
                        <span className="size-2 rounded-full" style={{ background: t.assignedTech.color ?? '#94a3b8' }} />
                        {t.assignedTech.name}
                      </>
                    ) : (
                      <span className="text-slate-400">Sin asignar</span>
                    )}
                  </span>
                  <span className={clsx('inline-flex items-center gap-1', t.overdue ? 'font-semibold text-red-600' : 'text-slate-500')}>
                    {t.overdue && <Clock className="size-3" />}
                    {fmtDate(t.estimatedDate)}
                  </span>
                </div>
              </button>
            ))}
            {!c.items.length && <p className="px-1 py-3 text-center text-xs text-slate-400">Sin tickets</p>}
          </div>
        </div>
      ))}
    </div>
  );
}
