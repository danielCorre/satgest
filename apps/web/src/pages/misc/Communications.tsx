import { useQuery } from '@tanstack/react-query';
import { Ban, Check, Copy, Mail, MessageCircle, RotateCcw, Send } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useToast } from '@/components/feedback';
import { Alert, Badge, Button, DataTable, EmptyState, ErrorState, Modal, PageHeader, Pagination, SearchInput, Select, StatCard } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { fmtDateTime } from '@/lib/format';
import { useAction, useUrlFilters } from '@/lib/hooks';
import { MESSAGE_CHANNEL, MESSAGE_STATUS, MESSAGE_STATUS_TONE, options } from '@/lib/labels';

interface Message {
  id: string;
  event: string;
  eventLabel: string;
  channel: 'EMAIL' | 'WHATSAPP';
  recipient: string | null;
  subject: string | null;
  body: string;
  status: string;
  error: string | null;
  attempts: number;
  sentAt: string | null;
  sentBy: { id: string; name: string } | null;
  createdAt: string;
  client: { id: string; name: string } | null;
  ticket: { id: string; number: string } | null;
}

/** Número para wa.me: solo dígitos y con prefijo internacional (por defecto, España). */
function waNumber(phone: string) {
  const raw = phone.trim();
  const digits = raw.replace(/\D/g, '');
  if (raw.startsWith('+')) return digits;
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.length === 9) return `34${digits}`;
  return digits;
}

/** Abre el mensaje ya redactado en el programa de correo o en WhatsApp (web o aplicación). */
export function composeLink(m: Pick<Message, 'channel' | 'recipient' | 'subject' | 'body'>) {
  if (!m.recipient) return null;
  if (m.channel === 'WHATSAPP') return `https://wa.me/${waNumber(m.recipient)}?text=${encodeURIComponent(m.body)}`;
  return `mailto:${encodeURIComponent(m.recipient)}?subject=${encodeURIComponent(m.subject ?? '')}&body=${encodeURIComponent(m.body)}`;
}

/**
 * Comunicaciones con clientes. Sin servidor propio no hay envío automático: cada aviso se prepara
 * con su plantilla, se envía con un clic desde el correo o el WhatsApp del taller y se marca como enviado.
 */
export function CommunicationsPage() {
  const toast = useToast();
  const { filters: f, setFilter } = useUrlFilters({ q: '', status: 'PENDIENTE', channel: '', page: '1' });
  const [open, setOpen] = useState<Message | null>(null);
  const params = { q: f.q, status: f.status === 'all' ? '' : f.status, channel: f.channel, page: f.page, pageSize: 30 };
  const list = useQuery({ queryKey: ['messages', params], queryFn: () => api.get<Paged<Message> & { byStatus: Record<string, number> }>('/communications/messages', params) });
  const after = { invalidate: [['messages'], ['communications']], onSuccess: () => setOpen(null) };
  const markSent = useAction((id: string) => api.post(`/communications/messages/${id}/sent`), { ...after, success: 'Marcado como enviado' });
  const discard = useAction((id: string) => api.post(`/communications/messages/${id}/discard`), { ...after, success: 'Comunicación descartada' });
  const reopen = useAction((id: string) => api.post(`/communications/messages/${id}/resend`), { ...after, success: 'Comunicación de nuevo pendiente' });
  const by = list.data?.byStatus ?? {};

  const copy = async (m: Message) => {
    await navigator.clipboard.writeText(m.subject ? `${m.subject}\n\n${m.body}` : m.body);
    toast.success('Texto copiado');
  };

  return (
    <>
      <PageHeader title="Comunicaciones" subtitle="Avisos a clientes por correo electrónico y WhatsApp" />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label="Pendientes de enviar" value={by.PENDIENTE ?? 0} tone={by.PENDIENTE ? 'orange' : 'gray'} onClick={() => setFilter({ status: 'PENDIENTE' })} />
        <StatCard label="Enviados" value={by.ENVIADO ?? 0} tone="green" onClick={() => setFilter({ status: 'ENVIADO' })} />
        <StatCard label="Descartados" value={by.DESCARTADO ?? 0} tone="gray" onClick={() => setFilter({ status: 'DESCARTADO' })} />
      </div>
      <Alert tone="blue" className="mb-4">
        Abra cada aviso pendiente y pulse «Enviar por correo» o «Enviar por WhatsApp»: se abre su programa de correo o WhatsApp con el destinatario y el texto ya escritos. Después de enviarlo, márquelo como enviado.
      </Alert>
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-4">
        <SearchInput className="sm:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Destinatario, asunto o cliente…" />
        <Select
          value={f.status}
          onChange={(e) => setFilter({ status: e.target.value })}
          options={[...options(MESSAGE_STATUS).filter((o) => ['PENDIENTE', 'ENVIADO', 'DESCARTADO'].includes(o.value)), { value: 'all', label: 'Todos los estados' }]}
        />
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
            empty={<EmptyState title={f.status === 'PENDIENTE' ? 'No hay avisos pendientes de enviar' : 'No hay comunicaciones'} />}
            columns={[
              { header: 'Fecha', cell: (m) => fmtDateTime(m.createdAt) },
              { header: 'Canal', cell: (m) => (m.channel === 'EMAIL' ? <Mail className="size-4 text-slate-500" aria-label="Correo" /> : <MessageCircle className="size-4 text-emerald-600" aria-label="WhatsApp" />) },
              { header: 'Evento', cell: (m) => <span className="text-xs">{m.eventLabel}</span> },
              { header: 'Destinatario', cell: (m) => <>{m.client?.name ?? '—'}<span className="block text-xs text-slate-500">{m.recipient ?? 'Sin dato de contacto'}</span></> },
              { header: 'Asunto', cell: (m) => <span className="line-clamp-1 max-w-72">{m.subject ?? m.body.slice(0, 80)}</span> },
              { header: 'Reparación', cell: (m) => m.ticket?.number ?? '—' },
              { header: 'Estado', cell: (m) => <Badge tone={MESSAGE_STATUS_TONE[m.status]}>{MESSAGE_STATUS[m.status] ?? m.status}</Badge> },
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
              {open.status === 'PENDIENTE' ? (
                <>
                  <Button icon={<Ban className="size-4" />} loading={discard.isPending} onClick={() => discard.mutate(open.id)}>
                    Descartar
                  </Button>
                  <Button variant="primary" icon={<Check className="size-4" />} loading={markSent.isPending} onClick={() => markSent.mutate(open.id)}>
                    Marcar como enviado
                  </Button>
                </>
              ) : (
                open.status !== 'ENVIADO' && (
                  <Button icon={<RotateCcw className="size-4" />} loading={reopen.isPending} onClick={() => reopen.mutate(open.id)}>
                    Volver a pendiente
                  </Button>
                )
              )}
            </>
          }
        >
          <dl className="mb-3 grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-slate-500">Canal</dt>
            <dd>{MESSAGE_CHANNEL[open.channel]}</dd>
            <dt className="text-slate-500">Destinatario</dt>
            <dd>{open.recipient ?? '—'}</dd>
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
              <Badge tone={MESSAGE_STATUS_TONE[open.status]}>{MESSAGE_STATUS[open.status] ?? open.status}</Badge>
              {open.sentAt && ` · enviado ${fmtDateTime(open.sentAt)}${open.sentBy ? ` por ${open.sentBy.name}` : ''}`}
            </dd>
          </dl>
          {open.error && <Alert tone="red" className="mb-3">{open.error}</Alert>}
          <pre className="max-h-96 overflow-auto rounded-md border border-slate-200 bg-slate-50 p-3 text-sm whitespace-pre-wrap">{open.body}</pre>
          <div className="mt-3 flex flex-wrap gap-2">
            {composeLink(open) ? (
              <a href={composeLink(open)!} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-1.5 rounded-md border border-transparent bg-action-600 px-3.5 py-2 text-sm font-medium whitespace-nowrap text-white shadow-xs transition-colors hover:bg-action-700">
                <Send className="size-4" />
                {open.channel === 'WHATSAPP' ? 'Enviar por WhatsApp' : 'Enviar por correo'}
              </a>
            ) : (
              <Alert tone="orange">El cliente no tiene {open.channel === 'WHATSAPP' ? 'teléfono' : 'correo'} en su ficha.</Alert>
            )}
            <Button icon={<Copy className="size-4" />} onClick={() => void copy(open)}>
              Copiar texto
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
