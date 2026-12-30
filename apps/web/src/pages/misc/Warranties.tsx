import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { Link } from 'react-router';
import { useConfirm } from '@/components/feedback';
import { Badge, Button, DataTable, EmptyState, ErrorState, PageHeader, Pagination, SearchInput, Select } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { daysBetween, fmtDate } from '@/lib/format';
import { useAction, useUrlFilters } from '@/lib/hooks';

interface WarrantyRow {
  id: string;
  startDate: string;
  endDate: string;
  terms: string | null;
  status: 'ACTIVA' | 'ANULADA';
  voidReason: string | null;
  expired: boolean;
  ticket: { id: string; number: string };
  client: { id: string; name: string };
  device: { id: string; brand: string | null; model: string | null; serialNumber: string | null };
  _count: { claims: number };
}

export function WarrantiesPage() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { filters: f, setFilter } = useUrlFilters({ q: '', state: 'vigentes', page: '1' });
  const params = { q: f.q, state: f.state, page: f.page, pageSize: 25 };
  const list = useQuery({ queryKey: ['warranties', params], queryFn: () => api.get<Paged<WarrantyRow>>('/warranties', params) });
  const voidW = useAction(({ id, reason }: { id: string; reason: string }) => api.post(`/warranties/${id}/void`, { reason }), { success: 'Garantía anulada', invalidate: [['warranties']] });
  const canVoid = can('tickets.qc') || can('tickets.update');

  return (
    <>
      <PageHeader title="Garantías" subtitle="Garantías de reparación emitidas al entregar los equipos" />
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-3">
        <SearchInput className="sm:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Nº de reparación, cliente o nº de serie…" />
        <Select
          value={f.state}
          onChange={(e) => setFilter({ state: e.target.value })}
          options={[
            { value: 'vigentes', label: 'Vigentes' },
            { value: 'caducadas', label: 'Caducadas' },
            { value: 'anuladas', label: 'Anuladas' },
            { value: 'todas', label: 'Todas' },
          ]}
        />
      </div>
      <div className="card">
        {list.isError ? (
          <ErrorState error={list.error} retry={list.refetch} />
        ) : (
          <DataTable
            rows={list.data?.items}
            loading={list.isLoading}
            rowKey={(w) => w.id}
            empty={<EmptyState icon={<ShieldCheck className="size-6" />} title="No hay garantías en esta vista" description="Las garantías se generan automáticamente al entregar una reparación finalizada." />}
            columns={[
              { header: 'Reparación', cell: (w) => <Link className="link font-medium" to={`/tickets/${w.ticket.id}`}>{w.ticket.number}</Link> },
              { header: 'Cliente', cell: (w) => <Link className="link" to={`/clientes/${w.client.id}`}>{w.client.name}</Link> },
              {
                header: 'Equipo',
                cell: (w) => (
                  <Link className="hover:underline" to={`/equipos/${w.device.id}`}>
                    {[w.device.brand, w.device.model].filter(Boolean).join(' ') || 'Equipo'}
                    {w.device.serialNumber && <span className="block font-mono text-xs text-slate-500">{w.device.serialNumber}</span>}
                  </Link>
                ),
              },
              { header: 'Desde', cell: (w) => fmtDate(w.startDate) },
              {
                header: 'Hasta',
                cell: (w) => {
                  const left = daysBetween(new Date(), w.endDate);
                  return (
                    <>
                      {fmtDate(w.endDate)}
                      {w.status === 'ACTIVA' && !w.expired && <span className={`block text-xs ${left <= 15 ? 'text-orange-600' : 'text-slate-500'}`}>quedan {left} días</span>}
                    </>
                  );
                },
              },
              {
                header: 'Estado',
                cell: (w) =>
                  w.status === 'ANULADA' ? (
                    <span title={w.voidReason ?? ''}>
                      <Badge tone="red">Anulada</Badge>
                    </span>
                  ) : w.expired ? (
                    <Badge>Caducada</Badge>
                  ) : (
                    <Badge tone="green">Vigente</Badge>
                  ),
              },
              { header: 'Reclamaciones', align: 'right', cell: (w) => w._count.claims },
              {
                header: '',
                align: 'right',
                cell: (w) =>
                  w.status === 'ACTIVA' &&
                  !w.expired && (
                    <div className="flex justify-end gap-1">
                      {can('tickets.create') && (
                        <Link to={`/tickets/nuevo?cliente=${w.client.id}`}>
                          <Button size="sm">Abrir reclamación</Button>
                        </Link>
                      )}
                      {canVoid && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const r = await confirm({
                              title: 'Anular garantía',
                              message: `La garantía de ${w.ticket.number} dejará de cubrir nuevas reparaciones. Indique el motivo (p. ej. manipulación por terceros, daño por uso indebido).`,
                              confirmLabel: 'Anular garantía',
                              danger: true,
                              input: { label: 'Motivo', required: true },
                            });
                            if (r.confirmed && r.text) voidW.mutate({ id: w.id, reason: r.text });
                          }}
                        >
                          Anular
                        </Button>
                      )}
                    </div>
                  ),
              },
            ]}
          />
        )}
        {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Al abrir una reclamación, seleccione el mismo equipo en el asistente: el sistema detecta la garantía vigente y marca la reparación como «en garantía».
      </p>
    </>
  );
}
