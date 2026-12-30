import { useQuery } from '@tanstack/react-query';
import { Clock, Hourglass, Inbox, Package, PlayCircle, Timer, Wrench } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Badge, Card, DataTable, EmptyState, PageHeader, StatCard } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { useUser } from '@/lib/auth';
import { fmtDate, fmtMinutes } from '@/lib/format';
import { PART_REQUEST_STATUS, PART_REQUEST_TONE } from '@/lib/labels';
import { TicketsTable, type TicketRow } from './TicketsTable';

interface Summary {
  assigned: number;
  pendingAcceptance: number;
  unassigned: number;
  inRepair: number;
  testing: number;
  waitingParts: number;
  minutesToday: number;
}
interface PartRequestRow {
  id: string;
  description: string;
  quantity: number;
  status: string;
  expectedAt: string | null;
  createdAt: string;
  ticket: { id: string; number: string };
  supplier: { name: string } | null;
}

/** Espacio de trabajo del técnico: trabajos asignados, cola sin asignar y repuestos solicitados. */
export function WorkshopPage() {
  const user = useUser();
  const navigate = useNavigate();
  const summary = useQuery({ queryKey: ['workshop', 'summary'], queryFn: () => api.get<Summary>('/workshop/summary'), refetchInterval: 60_000 });
  const pending = useQuery({ queryKey: ['workshop', 'pending'], queryFn: () => api.get<Paged<TicketRow>>('/tickets', { pendingAcceptance: 'true', pageSize: 50 }) });
  const mine = useQuery({ queryKey: ['workshop', 'mine'], queryFn: () => api.get<Paged<TicketRow>>('/tickets', { techId: 'me', open: 'true', sort: 'priority', dir: 'desc', pageSize: 100 }) });
  const queue = useQuery({ queryKey: ['workshop', 'queue'], queryFn: () => api.get<Paged<TicketRow>>('/tickets', { techId: 'none', status: 'RECIBIDO,PENDIENTE_DIAGNOSTICO', sort: 'priority', dir: 'desc', pageSize: 50 }) });
  const parts = useQuery({ queryKey: ['part-requests', 'mine'], queryFn: () => api.get<PartRequestRow[]>('/workshop/part-requests', { mine: 'true' }) });
  const s = summary.data;
  const accepted = mine.data?.items.filter((t) => t.acceptedAt) ?? [];

  return (
    <>
      <PageHeader title="Mi taller" subtitle={`Trabajo de ${user.name}`} />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatCard label="Asignados abiertos" value={s?.assigned ?? '—'} icon={<Wrench className="size-5" />} />
        <StatCard label="Pendientes de aceptar" value={s?.pendingAcceptance ?? '—'} tone="orange" icon={<Hourglass className="size-5" />} />
        <StatCard label="En diagnóstico / reparación" value={s?.inRepair ?? '—'} icon={<PlayCircle className="size-5" />} />
        <StatCard label="En pruebas" value={s?.testing ?? '—'} tone="navy" icon={<Clock className="size-5" />} />
        <StatCard label="Esperando repuestos" value={s?.waitingParts ?? '—'} tone="orange" icon={<Package className="size-5" />} />
        <StatCard label="Tiempo registrado hoy" value={fmtMinutes(s?.minutesToday)} tone="green" icon={<Timer className="size-5" />} />
      </div>
      <div className="space-y-4">
        {(pending.data?.items.length ?? 0) > 0 && (
          <Card title={<span className="text-orange-700">Trabajos asignados pendientes de aceptar</span>} bodyClassName="p-0">
            <TicketsTable rows={pending.data?.items} />
          </Card>
        )}
        <Card title="Mis trabajos en curso" bodyClassName="p-0">
          <TicketsTable rows={accepted} loading={mine.isLoading} />
        </Card>
        <Card title={`Cola sin asignar (${s?.unassigned ?? 0})`} bodyClassName="p-0">
          {queue.data?.items.length ? <TicketsTable rows={queue.data.items} /> : <EmptyState title="No hay equipos esperando diagnóstico" icon={<Inbox className="size-9" />} />}
        </Card>
        <Card title="Mis solicitudes de repuestos abiertas" bodyClassName="p-0">
          <DataTable
            rows={parts.data}
            loading={parts.isLoading}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/tickets/${r.ticket.id}`)}
            empty={<EmptyState title="Sin solicitudes abiertas" />}
            columns={[
              { header: 'Ticket', cell: (r) => <span className="font-medium text-action-700">{r.ticket.number}</span> },
              { header: 'Repuesto', cell: (r) => `${r.quantity} × ${r.description}` },
              { header: 'Proveedor', cell: (r) => r.supplier?.name ?? '—' },
              { header: 'Previsto', cell: (r) => fmtDate(r.expectedAt) },
              { header: 'Estado', cell: (r) => <Badge tone={PART_REQUEST_TONE[r.status]}>{PART_REQUEST_STATUS[r.status]}</Badge> },
            ]}
          />
        </Card>
      </div>
    </>
  );
}
