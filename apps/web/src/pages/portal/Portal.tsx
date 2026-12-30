import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Monitor, Receipt, Ticket } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router';
import { ClientTicketView, type PublicTicket } from '@/components/ClientTicketView';
import { Alert, Badge, Card, DataTable, EmptyState, ErrorState, Loading, PageHeader, StatCard } from '@/components/ui';
import { api } from '@/lib/api';
import { fmtDate, fmtMoney } from '@/lib/format';
import { INVOICE_TYPE, PAYMENT_STATUS, PAYMENT_STATUS_TONE, QUOTE_STATUS, QUOTE_STATUS_TONE, TICKET_STATUS_TONE, type TicketStatus } from '@/lib/labels';

interface Summary {
  client: { id: string; code: string; name: string; email: string | null; phone: string | null; preferredChannel: string; marketingConsent: boolean };
  company: { name: string; phone: string | null; email: string | null; address: string };
  stats: { open: number; closed: number; quotesPending: number; invoicesPending: number; devices: number };
}
interface PortalTicket {
  id: string;
  number: string;
  status: TicketStatus;
  statusLabel: string;
  receivedAt: string;
  estimatedDate: string | null;
  deliveredAt: string | null;
  problemDescription: string;
  device: { brand: string | null; model: string | null; category: { name: string } };
  pendingQuotes: number;
}

const useTickets = () => useQuery({ queryKey: ['portal', 'tickets'], queryFn: () => api.get<PortalTicket[]>('/portal/tickets') });

export function PortalHome() {
  const s = useQuery({ queryKey: ['portal', 'summary'], queryFn: () => api.get<Summary>('/portal/summary') });
  const tickets = useTickets();
  const navigate = useNavigate();
  if (s.isLoading) return <Loading />;
  if (s.isError) return <ErrorState error={s.error} retry={s.refetch} />;
  const d = s.data!;
  const open = tickets.data?.filter((t) => !['ENTREGADO', 'CANCELADO'].includes(t.status)) ?? [];
  return (
    <>
      <PageHeader title={`Hola, ${d.client.name}`} subtitle={`Cliente ${d.client.code}`} />
      {d.stats.quotesPending > 0 && (
        <Alert tone="orange" className="mb-4" title={`Tiene ${d.stats.quotesPending} presupuesto(s) pendiente(s) de aprobación`}>
          <Link to="/portal/presupuestos" className="font-medium underline">
            Revisar presupuestos
          </Link>
        </Alert>
      )}
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label="Reparaciones en curso" value={d.stats.open} icon={<Ticket className="size-5" />} onClick={() => navigate('/portal/reparaciones')} />
        <StatCard label="Presupuestos pendientes" value={d.stats.quotesPending} tone="orange" icon={<FileText className="size-5" />} onClick={() => navigate('/portal/presupuestos')} />
        <StatCard label="Facturas pendientes de pago" value={d.stats.invoicesPending} tone="red" icon={<Receipt className="size-5" />} onClick={() => navigate('/portal/facturas')} />
        <StatCard label="Equipos registrados" value={d.stats.devices} tone="navy" icon={<Monitor className="size-5" />} onClick={() => navigate('/portal/equipos')} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Reparaciones en curso" className="lg:col-span-2" bodyClassName="p-0">
          <TicketTable rows={open} empty="No tiene reparaciones en curso." />
        </Card>
        <Card title="Contacto del servicio técnico">
          <p className="font-medium">{d.company.name}</p>
          {d.company.address && <p className="text-slate-600">{d.company.address}</p>}
          {d.company.phone && <p className="mt-2">Tel.: {d.company.phone}</p>}
          {d.company.email && <p>{d.company.email}</p>}
        </Card>
      </div>
    </>
  );
}

function TicketTable({ rows, empty }: { rows: PortalTicket[] | undefined; empty: string }) {
  const navigate = useNavigate();
  return (
    <DataTable
      rows={rows}
      rowKey={(r) => r.id}
      onRowClick={(r) => navigate(`/portal/reparaciones/${r.id}`)}
      empty={<EmptyState title={empty} />}
      columns={[
        { header: 'Nº', cell: (r) => <span className="font-medium text-action-700">{r.number}</span> },
        { header: 'Equipo', cell: (r) => `${r.device.category.name} · ${[r.device.brand, r.device.model].filter(Boolean).join(' ')}` },
        { header: 'Entrada', cell: (r) => fmtDate(r.receivedAt) },
        { header: 'Previsto', cell: (r) => (r.deliveredAt ? `Entregado ${fmtDate(r.deliveredAt)}` : fmtDate(r.estimatedDate)) },
        {
          header: 'Estado',
          cell: (r) => (
            <div className="flex flex-wrap gap-1">
              <Badge tone={TICKET_STATUS_TONE[r.status]}>{r.statusLabel}</Badge>
              {r.pendingQuotes > 0 && <Badge tone="orange">Presupuesto pendiente</Badge>}
            </div>
          ),
        },
      ]}
    />
  );
}

export function PortalTickets() {
  const t = useTickets();
  return (
    <>
      <PageHeader title="Mis reparaciones" />
      <div className="card">{t.isError ? <ErrorState error={t.error} /> : <TicketTable rows={t.data} empty="Todavía no tiene reparaciones registradas." />}</div>
    </>
  );
}

export function PortalTicketDetail() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal', 'ticket', id], queryFn: () => api.get<PublicTicket>(`/portal/tickets/${id}`) });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} />;
  const refresh = () => Promise.all([qc.invalidateQueries({ queryKey: ['portal'] }), qc.invalidateQueries({ queryKey: ['notifications'] })]);
  return (
    <>
      <Link to="/portal/reparaciones" className="mb-3 inline-block text-sm link">
        ← Mis reparaciones
      </Link>
      <ClientTicketView
        ticket={q.data!}
        actions={{
          showPhotos: true,
          quotePdfUrl: (qid) => `/api/portal/quotes/${qid}/pdf`,
          invoicePdfUrl: (iid) => `/api/portal/invoices/${iid}/pdf`,
          decide: async (qid, payload) => {
            await api.post(`/portal/quotes/${qid}/decision`, payload);
            await refresh();
          },
          sendMessage: async (body) => {
            await api.post(`/portal/tickets/${id}/messages`, { body });
            await refresh();
          },
        }}
      />
    </>
  );
}

interface PortalQuote {
  id: string;
  number: string;
  status: string;
  issueDate: string;
  validUntil: string;
  total: number;
  ticket: { id: string; number: string } | null;
}
export function PortalQuotes() {
  const q = useQuery({ queryKey: ['portal', 'quotes'], queryFn: () => api.get<PortalQuote[]>('/portal/quotes') });
  const navigate = useNavigate();
  return (
    <>
      <PageHeader title="Presupuestos" subtitle="Para aprobar o rechazar un presupuesto, ábralo desde la reparación correspondiente." />
      <div className="card">
        <DataTable
          rows={q.data}
          loading={q.isLoading}
          rowKey={(r) => r.id}
          empty={<EmptyState title="No tiene presupuestos" />}
          onRowClick={(r) => r.ticket && navigate(`/portal/reparaciones/${r.ticket.id}`)}
          columns={[
            { header: 'Nº', cell: (r) => <span className="font-medium">{r.number}</span> },
            { header: 'Reparación', cell: (r) => r.ticket?.number ?? '—' },
            { header: 'Fecha', cell: (r) => fmtDate(r.issueDate) },
            { header: 'Válido hasta', cell: (r) => fmtDate(r.validUntil) },
            { header: 'Total', align: 'right', cell: (r) => fmtMoney(r.total) },
            { header: 'Estado', cell: (r) => <Badge tone={QUOTE_STATUS_TONE[r.status]}>{QUOTE_STATUS[r.status]}</Badge> },
            {
              header: '',
              align: 'right',
              cell: (r) => (
                <a href={`/api/portal/quotes/${r.id}/pdf`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 link">
                  <Download className="size-4" /> PDF
                </a>
              ),
            },
          ]}
        />
      </div>
    </>
  );
}

interface PortalInvoice {
  id: string;
  number: string;
  type: string;
  status: string;
  issueDate: string;
  dueDate: string | null;
  total: number;
  paidAmount: number;
  paymentStatus: string;
  ticket: { id: string; number: string } | null;
}
export function PortalInvoices() {
  const q = useQuery({ queryKey: ['portal', 'invoices'], queryFn: () => api.get<PortalInvoice[]>('/portal/invoices') });
  return (
    <>
      <PageHeader title="Facturas" />
      <div className="card">
        <DataTable
          rows={q.data}
          loading={q.isLoading}
          rowKey={(r) => r.id}
          empty={<EmptyState title="No tiene facturas" />}
          columns={[
            { header: 'Nº', cell: (r) => <span className="font-medium">{r.number}</span> },
            { header: 'Tipo', cell: (r) => INVOICE_TYPE[r.type] },
            { header: 'Fecha', cell: (r) => fmtDate(r.issueDate) },
            { header: 'Vencimiento', cell: (r) => fmtDate(r.dueDate) },
            { header: 'Reparación', cell: (r) => r.ticket?.number ?? '—' },
            { header: 'Total', align: 'right', cell: (r) => fmtMoney(r.total) },
            { header: 'Pagado', align: 'right', cell: (r) => fmtMoney(r.paidAmount) },
            { header: 'Estado', cell: (r) => (r.status === 'ANULADA' ? <Badge tone="red">Anulada</Badge> : r.total < 0 ? <Badge tone="violet">Abono</Badge> : <Badge tone={PAYMENT_STATUS_TONE[r.paymentStatus]}>{PAYMENT_STATUS[r.paymentStatus]}</Badge>) },
            {
              header: '',
              align: 'right',
              cell: (r) => (
                <a href={`/api/portal/invoices/${r.id}/pdf?download=1`} className="inline-flex items-center gap-1 link">
                  <Download className="size-4" /> PDF
                </a>
              ),
            },
          ]}
        />
      </div>
    </>
  );
}

interface PortalDevice {
  id: string;
  category: string;
  brand: string | null;
  model: string | null;
  serialNumber: string | null;
  inventoryNumber: string | null;
  purchaseDate: string | null;
  warrantyUntil: string | null;
  tickets: { id: string; number: string; status: TicketStatus; statusLabel: string; receivedAt: string }[];
}
export function PortalDevices() {
  const q = useQuery({ queryKey: ['portal', 'devices'], queryFn: () => api.get<PortalDevice[]>('/portal/devices') });
  if (q.isLoading) return <Loading />;
  return (
    <>
      <PageHeader title="Mis equipos" />
      {!q.data?.length ? (
        <div className="card">
          <EmptyState title="No tiene equipos registrados" />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {q.data.map((d) => (
            <Card key={d.id} title={`${d.category} · ${[d.brand, d.model].filter(Boolean).join(' ')}`} actions={d.warrantyUntil && <Badge tone="green">Garantía hasta {fmtDate(d.warrantyUntil)}</Badge>}>
              <p className="text-sm text-slate-600">
                {d.serialNumber ? `S/N ${d.serialNumber}` : 'Sin nº de serie'}
                {d.inventoryNumber && ` · Inventario ${d.inventoryNumber}`}
              </p>
              <ul className="mt-3 divide-y divide-slate-100">
                {d.tickets.map((t) => (
                  <li key={t.id} className="flex items-center justify-between py-1.5 text-sm">
                    <Link to={`/portal/reparaciones/${t.id}`} className="link">
                      {t.number}
                    </Link>
                    <span className="text-slate-500">{fmtDate(t.receivedAt)}</span>
                    <Badge tone={TICKET_STATUS_TONE[t.status]}>{t.statusLabel}</Badge>
                  </li>
                ))}
                {!d.tickets.length && <li className="py-2 text-sm text-slate-500">Sin intervenciones</li>}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
