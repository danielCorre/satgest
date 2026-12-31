import clsx from 'clsx';
import { Clock, MessageSquare } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Badge, DataTable, EmptyState } from '@/components/ui';
import { fmtDate } from '@/lib/format';
import { PRIORITY, PRIORITY_TONE, TICKET_STATUS, TICKET_STATUS_TONE, type Priority, type TicketStatus } from '@/lib/labels';

export interface TicketRow {
  id: string;
  number: string;
  status: TicketStatus;
  priority: Priority;
  incidentType: string;
  receivedAt: string;
  estimatedDate: string | null;
  deliveredAt: string | null;
  problemDescription: string;
  isWarranty: boolean;
  acceptedAt: string | null;
  overdue: boolean;
  /** Mensajes del cliente en el portal sin leer. */
  unreadClientMessages?: number;
  client: { id: string; name: string; code: string; center: string | null };
  device: { id: string; brand: string; model: string; serialNumber: string | null; category: { name: string } };
  assignedTech: { id: string; name: string; color: string | null } | null;
  branch: { id: string; name: string } | null;
}

export function TicketsTable({ rows, loading, hideClient }: { rows: TicketRow[] | undefined; loading?: boolean; hideClient?: boolean }) {
  const navigate = useNavigate();
  return (
    <DataTable
      rows={rows}
      loading={loading}
      rowKey={(r) => r.id}
      onRowClick={(r) => navigate(`/tickets/${r.id}`)}
      empty={<EmptyState title="No hay reparaciones que coincidan con los filtros" />}
      columns={[
        {
          header: 'Ticket',
          cell: (r) => (
            <div>
              <p className="flex items-center gap-1.5 font-semibold text-action-700">
                {r.number}
                {!!r.unreadClientMessages && (
                  <span title={`${r.unreadClientMessages} mensaje(s) del cliente sin leer`}>
                    <Badge tone="blue" className="font-normal">
                      <MessageSquare className="size-3" /> {r.unreadClientMessages}
                    </Badge>
                  </span>
                )}
              </p>
              <p className="text-xs text-slate-500">{fmtDate(r.receivedAt)}</p>
            </div>
          ),
        },
        ...(hideClient
          ? []
          : [
              {
                header: 'Cliente',
                cell: (r: TicketRow) => (
                  <div>
                    <p className="font-medium text-slate-800">{r.client.name}</p>
                    <p className="text-xs text-slate-500">{r.client.center}</p>
                  </div>
                ),
              },
            ]),
        {
          header: 'Equipo',
          cell: (r) => (
            <div className="max-w-64">
              <p className="truncate">
                {r.device.brand} {r.device.model}
              </p>
              <p className="truncate text-xs text-slate-500">{r.problemDescription}</p>
            </div>
          ),
        },
        {
          header: 'Estado',
          cell: (r) => (
            <div className="flex flex-col items-start gap-1">
              <Badge tone={TICKET_STATUS_TONE[r.status]}>{TICKET_STATUS[r.status]}</Badge>
              {r.isWarranty && <Badge tone="teal">Garantía</Badge>}
            </div>
          ),
        },
        { header: 'Prioridad', cell: (r) => <Badge tone={PRIORITY_TONE[r.priority]}>{PRIORITY[r.priority]}</Badge> },
        {
          header: 'Técnico',
          cell: (r) =>
            r.assignedTech ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ background: r.assignedTech.color ?? '#94a3b8' }} />
                {r.assignedTech.name}
                {!r.acceptedAt && r.status !== 'ENTREGADO' && <span className="text-[11px] text-amber-700">(sin aceptar)</span>}
              </span>
            ) : (
              <span className="text-slate-400">Sin asignar</span>
            ),
        },
        {
          header: 'Previsto',
          cell: (r) =>
            r.deliveredAt ? (
              <span className="text-xs text-slate-500">Entregado {fmtDate(r.deliveredAt)}</span>
            ) : (
              <span className={clsx('inline-flex items-center gap-1', r.overdue && 'font-semibold text-red-600')}>
                {r.overdue && <Clock className="size-3.5" />}
                {fmtDate(r.estimatedDate)}
              </span>
            ),
        },
      ]}
    />
  );
}
