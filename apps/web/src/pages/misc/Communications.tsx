import { useQuery } from '@tanstack/react-query';
import { Mail, MessageCircle, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Alert, Badge, Button, DataTable, EmptyState, ErrorState, Modal, PageHeader, Pagination, SearchInput, Select, StatCard } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';
import { useAction, useUrlFilters } from '@/lib/hooks';
import { MESSAGE_CHANNEL, MESSAGE_STATUS, MESSAGE_STATUS_TONE, options } from '@/lib/labels';

interface Message {
  id: string;
  event: string;
  eventLabel: string;
  channel: 'EMAIL' | 'WHATSAPP';
  recipient: string;
  subject: string | null;
  body: string;
  status: string;
  error: string | null;
  attempts: number;
  sentAt: string | null;
  createdAt: string;
  client: { id: string; name: string } | null;
  ticket: { id: string; number: string } | null;
}

export function CommunicationsPage() {
  const { can } = useAuth();
  const { filters: f, setFilter } = useUrlFilters({ q: '', status: '', channel: '', page: '1' });
  const [open, setOpen] = useState<Message | null>(null);
  const params = { q: f.q, status: f.status, channel: f.channel, page: f.page, pageSize: 30 };
  const list = useQuery({ queryKey: ['messages', params], queryFn: () => api.get<Paged<Message> & { byStatus: Record<string, number> }>('/communications/messages', params) });
  const resend = useAction((id: string) => api.post<{ status: string; error?: string }>(`/communications/messages/${id}/resend`), {
    success: (r) => (r?.status === 'ENVIADO' ? 'Mensaje enviado' : `Resultado: ${MESSAGE_STATUS[r?.status ?? ''] ?? r?.status}`),
    invalidate: [['messages']],
    onSuccess: () => setOpen(null),
  });
  const by = list.data?.byStatus ?? {};
  return (
    <>
      <PageHeader title="Comunicaciones" subtitle="Registro de correos y mensajes de WhatsApp enviados a clientes" />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Enviados" value={by.ENVIADO ?? 0} tone="green" onClick={() => setFilter({ status: 'ENVIADO' })} />
        <StatCard label="Pendientes" value={by.PENDIENTE ?? 0} tone="blue" onClick={() => setFilter({ status: 'PENDIENTE' })} />
        <StatCard label="Con error" value={by.ERROR ?? 0} tone={by.ERROR ? 'red' : 'gray'} onClick={() => setFilter({ status: 'ERROR' })} />
        <StatCard label="Canal no configurado" value={by.NO_CONFIGURADO ?? 0} tone={by.NO_CONFIGURADO ? 'orange' : 'gray'} onClick={() => setFilter({ status: 'NO_CONFIGURADO' })} />
      </div>
      {(by.NO_CONFIGURADO ?? 0) > 0 && (
        <Alert tone="orange" className="mb-4" title="Hay mensajes que no se han podido enviar porque el canal no está configurado">
          Configure el servidor de correo (SMTP) o la API de WhatsApp Business en el archivo de entorno del servidor. Consulte docs/INTEGRACIONES.md. {can('settings.manage') && <Link className="link" to="/admin/configuracion?tab=integraciones">Ver estado de las integraciones</Link>}
        </Alert>
      )}
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-4">
        <SearchInput className="sm:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Destinatario, asunto o cliente…" />
        <Select value={f.status} onChange={(e) => setFilter({ status: e.target.value })} placeholder="Todos los estados" options={options(MESSAGE_STATUS)} />
        <Select value={f.channel} onChange={(e) => setFilter({ channel: e.target.value })} placeholder="Todos los canales" options={options(MESSAGE_CHANNEL)} />
      </div>
      <div className="card">
        {list.isError ? (
          <ErrorState error={list.error} retry={list.refetch} />
        ) : (
          <DataTable
            rows={list.data?.items}
            loading={list.isLoading}
            rowKey={(m) => m.id}
            onRowClick={setOpen}
            empty={<EmptyState title="No hay comunicaciones" />}
            columns={[
              { header: 'Fecha', cell: (m) => fmtDateTime(m.createdAt) },
              { header: 'Canal', cell: (m) => (m.channel === 'EMAIL' ? <Mail className="size-4 text-slate-500" aria-label="Correo" /> : <MessageCircle className="size-4 text-emerald-600" aria-label="WhatsApp" />) },
              { header: 'Evento', cell: (m) => <span className="text-xs">{m.eventLabel}</span> },
              { header: 'Destinatario', cell: (m) => <>{m.client?.name ?? '—'}<span className="block text-xs text-slate-500">{m.recipient}</span></> },
              { header: 'Asunto', cell: (m) => <span className="line-clamp-1 max-w-72">{m.subject ?? m.body.slice(0, 80)}</span> },
              { header: 'Reparación', cell: (m) => m.ticket?.number ?? '—' },
              { header: 'Estado', cell: (m) => <Badge tone={MESSAGE_STATUS_TONE[m.status]}>{MESSAGE_STATUS[m.status]}</Badge> },
            ]}
          />
        )}
        {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
      {open && (
        <Modal
          open
          onClose={() => setOpen(null)}
          size="lg"
          title={open.subject ?? open.eventLabel}
          footer={
            <>
              <Button onClick={() => setOpen(null)}>Cerrar</Button>
              {open.status !== 'ENVIADO' && (
                <Button variant="primary" icon={<RefreshCw className="size-4" />} loading={resend.isPending} onClick={() => resend.mutate(open.id)}>
                  Reintentar envío
                </Button>
              )}
            </>
          }
        >
          <dl className="mb-3 grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-slate-500">Canal</dt>
            <dd>{MESSAGE_CHANNEL[open.channel]}</dd>
            <dt className="text-slate-500">Destinatario</dt>
            <dd>{open.recipient}</dd>
            <dt className="text-slate-500">Cliente</dt>
            <dd>{open.client ? <Link className="link" to={`/clientes/${open.client.id}`}>{open.client.name}</Link> : '—'}</dd>
            {open.ticket && (
              <>
                <dt className="text-slate-500">Reparación</dt>
                <dd>
                  <Link className="link" to={`/tickets/${open.ticket.id}`}>
                    {open.ticket.number}
                  </Link>
                </dd>
              </>
            )}
            <dt className="text-slate-500">Estado</dt>
            <dd>
              <Badge tone={MESSAGE_STATUS_TONE[open.status]}>{MESSAGE_STATUS[open.status]}</Badge> · {open.attempts} intento(s){open.sentAt && ` · enviado ${fmtDateTime(open.sentAt)}`}
            </dd>
          </dl>
          {open.error && <Alert tone="red" className="mb-3">{open.error}</Alert>}
          <pre className="max-h-96 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 text-sm whitespace-pre-wrap">{open.body}</pre>
        </Modal>
      )}
    </>
  );
}
