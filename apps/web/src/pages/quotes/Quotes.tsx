import { useQuery } from '@tanstack/react-query';
import { Check, Copy, Download, FileSpreadsheet, FileText, Plus, Receipt, RotateCcw, Save, Send, Trash, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useConfirm, useToast } from '@/components/feedback';
import { ClientFormModal, ClientPicker, type Client } from '@/components/forms';
import { LinesEditor, previewTotals, toDraft, toPayload, TotalsBox, type LineDraft } from '@/components/LinesEditor';
import { Alert, Badge, Button, Card, Checkbox, DataTable, DefinitionList, ErrorState, Input, Loading, Modal, PageHeader, Pagination, SearchInput, Select, Textarea } from '@/components/ui';
import { api, download, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, toInputDate } from '@/lib/format';
import { useAction, useUrlFilters } from '@/lib/hooks';
import { DECISION_CHANNEL, INVOICE_STATUS, INVOICE_STATUS_TONE, LINE_TYPE, QUOTE_EVENT, QUOTE_STATUS, QUOTE_STATUS_TONE, options } from '@/lib/labels';
import { useSettings } from '@/lib/queries';

interface QuoteRow {
  id: string;
  number: string;
  status: string;
  issueDate: string;
  validUntil: string;
  total: number;
  taxBase: number;
  client: { id: string; name: string; code: string };
  ticket: { id: string; number: string } | null;
  createdBy: { name: string };
  decidedAt: string | null;
}

// ───────────────────────── Listado ─────────────────────────

const DEFAULTS = { q: '', status: '', from: '', to: '', page: '1' };

export function QuotesPage() {
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { filters: f, setFilter } = useUrlFilters(DEFAULTS);
  const [creating, setCreating] = useState(false);
  const params = { q: f.q, status: f.status, from: f.from, to: f.to, page: f.page, pageSize: 25 };
  const list = useQuery({ queryKey: ['quotes', params], queryFn: () => api.get<Paged<QuoteRow>>('/quotes', params) });

  return (
    <>
      <PageHeader
        title="Presupuestos"
        subtitle="Propuestas económicas enviadas a clientes y su aceptación"
        actions={
          <>
            <Button icon={<FileSpreadsheet className="size-4" />} onClick={() => download('/quotes', { ...params, export: 'xlsx' }).catch(toast.error)}>
              Excel
            </Button>
            <Button icon={<Download className="size-4" />} onClick={() => download('/quotes', { ...params, export: 'csv' }).catch(toast.error)}>
              CSV
            </Button>
            {can('quotes.create') && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                Nuevo presupuesto
              </Button>
            )}
          </>
        }
      />
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
        <SearchInput className="lg:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Número, cliente o nº de reparación…" />
        <Select
          value={f.status}
          onChange={(e) => setFilter({ status: e.target.value })}
          placeholder="Todos los estados"
          options={[...(f.status.includes(',') ? [{ value: f.status, label: f.status.split(',').map((s) => QUOTE_STATUS[s] ?? s).join(' / ') }] : []), ...options(QUOTE_STATUS)]}
        />
        <input type="date" className="input" value={f.from} onChange={(e) => setFilter({ from: e.target.value })} aria-label="Desde" title="Fecha desde" />
        <input type="date" className="input" value={f.to} onChange={(e) => setFilter({ to: e.target.value })} aria-label="Hasta" title="Fecha hasta" />
      </div>
      <div className="card">
        {list.isError ? (
          <ErrorState error={list.error} retry={list.refetch} />
        ) : (
          <DataTable
            rows={list.data?.items}
            loading={list.isLoading}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/presupuestos/${r.id}`)}
            columns={[
              { header: 'Número', cell: (r) => <span className="font-semibold text-action-700">{r.number}</span> },
              { header: 'Fecha', cell: (r) => fmtDate(r.issueDate) },
              { header: 'Cliente', cell: (r) => r.client.name },
              { header: 'Reparación', cell: (r) => r.ticket?.number ?? '—' },
              { header: 'Estado', cell: (r) => <Badge tone={QUOTE_STATUS_TONE[r.status]}>{QUOTE_STATUS[r.status]}</Badge> },
              { header: 'Válido hasta', cell: (r) => fmtDate(r.validUntil) },
              { header: 'Total', align: 'right', cell: (r) => <span className="font-medium">{fmtMoney(r.total)}</span> },
            ]}
          />
        )}
        {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
      <NewQuoteModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function NewQuoteModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [client, setClient] = useState<Pick<Client, 'id' | 'name' | 'code'> | null>(null);
  const [newClient, setNewClient] = useState(false);
  const create = useAction((clientId: string) => api.post<{ id: string; number: string }>('/quotes', { clientId, lines: [] }), {
    invalidate: [['quotes']],
    success: (q) => `Presupuesto ${q.number} creado`,
    onSuccess: (q) => navigate(`/presupuestos/${q.id}`),
  });
  return (
    <>
      <Modal
        open={open && !newClient}
        onClose={onClose}
        title="Nuevo presupuesto"
        footer={
          <>
            <Button onClick={onClose}>Cancelar</Button>
            <Button variant="primary" disabled={!client} loading={create.isPending} onClick={() => client && create.mutate(client.id)}>
              Crear borrador
            </Button>
          </>
        }
      >
        <p className="mb-3 text-sm text-slate-600">
          Seleccione el cliente. Para presupuestar una reparación concreta, créelo desde la ficha de la reparación (pestaña «Económico») y se vinculará automáticamente.
        </p>
        <ClientPicker value={client} onChange={setClient} onCreate={() => setNewClient(true)} />
      </Modal>
      <ClientFormModal
        open={open && newClient}
        onClose={() => setNewClient(false)}
        onSaved={(c) => {
          setClient(c);
          setNewClient(false);
        }}
      />
    </>
  );
}

// ───────────────────────── Ficha / editor ─────────────────────────

interface QuoteDetail {
  id: string;
  number: string;
  status: string;
  issueDate: string;
  validUntil: string;
  globalDiscountPct: number;
  subtotal: number;
  discountTotal: number;
  taxBase: number;
  taxTotal: number;
  total: number;
  notes: string | null;
  conditions: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  decidedAt: string | null;
  decisionChannel: string | null;
  decisionName: string | null;
  decisionComment: string | null;
  decisionIp: string | null;
  createdAt: string;
  client: Client;
  ticket: { id: string; number: string; status: string; device: { brand: string | null; model: string | null; serialNumber: string | null; category: { name: string } } } | null;
  lines: { id: string; type: string; productId: string | null; description: string; quantity: number; unitPrice: number; discountPct: number; taxRate: number; lineBase: number; product: { code: string; name: string; stock: number } | null }[];
  events: { id: string; type: string; channel: string | null; actorName: string | null; comment: string | null; ip: string | null; createdAt: string; user: { name: string } | null }[];
  createdBy: { id: string; name: string };
  invoices: { id: string; number: string | null; status: string; total: number }[];
}

export function QuoteDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const settings = useSettings();
  const q = useQuery({ queryKey: ['quote', id], queryFn: () => api.get<QuoteDetail>(`/quotes/${id}`) });
  const quote = q.data;
  const editable = quote?.status === 'BORRADOR' && can('quotes.create');

  // Borrador local del editor (se reinicia al cargar una versión nueva del servidor).
  const [lines, setLines] = useState<LineDraft[]>([]);
  const [meta, setMeta] = useState({ validUntil: '', globalDiscountPct: '0', notes: '', conditions: '' });
  const [dirty, setDirty] = useState(false);
  const [deciding, setDeciding] = useState<null | 'APROBADO' | 'RECHAZADO'>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!quote) return;
    setLines(quote.lines.map(toDraft));
    setMeta({ validUntil: toInputDate(quote.validUntil), globalDiscountPct: String(quote.globalDiscountPct), notes: quote.notes ?? '', conditions: quote.conditions ?? '' });
    setDirty(false);
  }, [quote]);

  const totals = useMemo(() => previewTotals(lines, Number(meta.globalDiscountPct.replace(',', '.')) || 0), [lines, meta.globalDiscountPct]);

  const save = useAction(
    () =>
      api.put(`/quotes/${id}`, {
        validUntil: meta.validUntil || null,
        globalDiscountPct: Number(meta.globalDiscountPct.replace(',', '.')) || 0,
        notes: meta.notes || null,
        conditions: meta.conditions || null,
        lines: toPayload(lines),
      }),
    { success: 'Presupuesto guardado', invalidate: [['quote', id], ['quotes']] },
  );
  const reopen = useAction(() => api.post(`/quotes/${id}/reopen`), { success: 'Presupuesto reabierto como borrador', invalidate: [['quote', id], ['quotes']] });
  const duplicate = useAction(() => api.post<{ id: string; number: string }>(`/quotes/${id}/duplicate`), {
    success: (c) => `Copia creada: ${c.number}`,
    invalidate: [['quotes']],
    onSuccess: (c) => navigate(`/presupuestos/${c.id}`),
  });
  const remove = useAction(() => api.del(`/quotes/${id}`), { success: 'Borrador eliminado', invalidate: [['quotes']], onSuccess: () => navigate('/presupuestos') });
  const invoice = useAction(() => api.post<{ id: string }>('/invoices', { clientId: quote!.client.id, quoteId: quote!.id, ticketId: quote!.ticket?.id ?? null }), {
    success: 'Borrador de factura creado',
    invalidate: [['invoices'], ['quote', id]],
    onSuccess: (inv) => navigate(`/facturas/${inv.id}`),
  });

  if (q.isLoading) return <Loading />;
  if (q.isError || !quote) return <ErrorState error={q.error} retry={q.refetch} />;

  const pending = quote.status === 'ENVIADO' || quote.status === 'PENDIENTE_APROBACION';
  const expired = new Date(quote.validUntil) < new Date(new Date().setHours(0, 0, 0, 0));
  const canReopen = can('quotes.create') && !['BORRADOR', 'APROBADO'].includes(quote.status) && quote.invoices.length === 0;
  const canInvoice = quote.status === 'APROBADO' && can('invoices.create') && quote.invoices.filter((i) => i.status !== 'ANULADA').length === 0;
  const markDirty = () => setDirty(true);

  return (
    <>
      <PageHeader
        back={<Link to="/presupuestos" className="link text-sm">← Presupuestos</Link>}
        title={
          <span className="flex flex-wrap items-center gap-2">
            Presupuesto {quote.number}
            <Badge tone={QUOTE_STATUS_TONE[quote.status]}>{QUOTE_STATUS[quote.status]}</Badge>
          </span>
        }
        subtitle={`${quote.client.name} · creado el ${fmtDate(quote.createdAt)} por ${quote.createdBy.name}`}
        actions={
          <>
            <a href={`/api/quotes/${quote.id}/pdf`} target="_blank" rel="noreferrer">
              <Button icon={<FileText className="size-4" />}>PDF</Button>
            </a>
            {can('quotes.create') && (
              <Button icon={<Copy className="size-4" />} loading={duplicate.isPending} onClick={() => duplicate.mutate()}>
                Duplicar
              </Button>
            )}
            {canReopen && (
              <Button
                icon={<RotateCcw className="size-4" />}
                loading={reopen.isPending}
                onClick={async () => {
                  const r = await confirm({ title: 'Reabrir presupuesto', message: 'Volverá a estado borrador para modificarlo y enviarlo de nuevo. Se conserva el historial de eventos.', confirmLabel: 'Reabrir' });
                  if (r.confirmed) reopen.mutate();
                }}
              >
                Reabrir
              </Button>
            )}
            {editable && !quote.sentAt && (
              <Button
                variant="danger"
                icon={<Trash className="size-4" />}
                onClick={async () => {
                  const r = await confirm({ title: 'Eliminar borrador', message: `Se eliminará el presupuesto ${quote.number}. Esta acción no se puede deshacer.`, confirmLabel: 'Eliminar', danger: true });
                  if (r.confirmed) remove.mutate();
                }}
              >
                Eliminar
              </Button>
            )}
            {editable && (
              <Button variant="primary" icon={<Save className="size-4" />} loading={save.isPending} disabled={!dirty} onClick={() => save.mutate()}>
                Guardar
              </Button>
            )}
            {quote.status === 'BORRADOR' && can('quotes.send') && (
              <Button variant="success" icon={<Send className="size-4" />} onClick={() => setSending(true)} disabled={dirty || quote.lines.length === 0} title={dirty ? 'Guarde los cambios antes de enviar' : undefined}>
                Enviar al cliente
              </Button>
            )}
            {pending && can('quotes.decide') && (
              <>
                <Button variant="success" icon={<Check className="size-4" />} onClick={() => setDeciding('APROBADO')} disabled={expired}>
                  Registrar aceptación
                </Button>
                <Button variant="danger" icon={<X className="size-4" />} onClick={() => setDeciding('RECHAZADO')} disabled={expired}>
                  Registrar rechazo
                </Button>
              </>
            )}
            {canInvoice && (
              <Button variant="primary" icon={<Receipt className="size-4" />} loading={invoice.isPending} onClick={() => invoice.mutate()}>
                Facturar
              </Button>
            )}
          </>
        }
      />

      {dirty && <Alert tone="orange" className="mb-4">Hay cambios sin guardar.</Alert>}
      {pending && expired && <Alert tone="red" className="mb-4">El presupuesto ha superado su fecha de validez. Reábralo para actualizarlo y enviarlo de nuevo.</Alert>}
      {quote.status === 'BORRADOR' && quote.lines.length === 0 && !dirty && (
        <Alert tone="blue" className="mb-4">Añada los conceptos del presupuesto y pulse «Guardar». Después podrá enviarlo al cliente por correo o entregarlo en mano.</Alert>
      )}

      <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <Card title="Conceptos" bodyClassName="p-0">
            {editable ? (
              <div className="p-3">
                <LinesEditor
                  lines={lines}
                  onChange={(l) => {
                    setLines(l);
                    markDirty();
                  }}
                  defaultTax={settings.data?.defaultTaxRate ?? 21}
                />
              </div>
            ) : (
              <ReadOnlyLines lines={quote.lines} />
            )}
            <div className="border-t border-slate-100 p-4">
              {editable ? (
                <div className="flex flex-col gap-4 md:flex-row md:items-start">
                  <div className="grid flex-1 gap-3 sm:grid-cols-2">
                    <Input
                      label="Válido hasta"
                      type="date"
                      value={meta.validUntil}
                      onChange={(e) => {
                        setMeta({ ...meta, validUntil: e.target.value });
                        markDirty();
                      }}
                      error={save.fieldErrors.validUntil}
                    />
                    <Input
                      label="Descuento global (%)"
                      inputMode="decimal"
                      value={meta.globalDiscountPct}
                      onChange={(e) => {
                        setMeta({ ...meta, globalDiscountPct: e.target.value });
                        markDirty();
                      }}
                      error={save.fieldErrors.globalDiscountPct}
                    />
                  </div>
                  <TotalsBox totals={totals} />
                </div>
              ) : (
                <TotalsBox
                  totals={{
                    subtotal: quote.subtotal,
                    discount: quote.discountTotal,
                    taxBase: quote.taxBase,
                    taxTotal: quote.taxTotal,
                    total: quote.total,
                    breakdown: breakdownOf(quote.lines, quote.globalDiscountPct),
                    lineBases: [],
                  }}
                />
              )}
            </div>
          </Card>

          <Card title="Observaciones y condiciones">
            {editable ? (
              <div className="grid gap-3">
                <Textarea
                  label="Observaciones (visibles para el cliente)"
                  rows={3}
                  value={meta.notes}
                  onChange={(e) => {
                    setMeta({ ...meta, notes: e.target.value });
                    markDirty();
                  }}
                />
                <Textarea
                  label="Condiciones particulares"
                  hint="Si se deja vacío se imprimen las condiciones generales configuradas para presupuestos."
                  rows={4}
                  value={meta.conditions}
                  onChange={(e) => {
                    setMeta({ ...meta, conditions: e.target.value });
                    markDirty();
                  }}
                />
              </div>
            ) : (
              <DefinitionList
                cols={1}
                items={[
                  ['Observaciones', quote.notes ? <span className="whitespace-pre-line">{quote.notes}</span> : '—'],
                  ['Condiciones particulares', quote.conditions ? <span className="whitespace-pre-line">{quote.conditions}</span> : 'Condiciones generales'],
                ]}
              />
            )}
          </Card>
        </div>

        <div className="space-y-4">
          <Card title="Cliente">
            <Link to={`/clientes/${quote.client.id}`} className="link font-medium">
              {quote.client.name}
            </Link>
            <p className="text-sm text-slate-500">{[quote.client.taxId, quote.client.phone, quote.client.email].filter(Boolean).join(' · ')}</p>
          </Card>
          {quote.ticket && (
            <Card title="Reparación">
              <Link to={`/tickets/${quote.ticket.id}?tab=economico`} className="link font-medium">
                {quote.ticket.number}
              </Link>
              <p className="text-sm text-slate-500">
                {quote.ticket.device.category.name} · {[quote.ticket.device.brand, quote.ticket.device.model].filter(Boolean).join(' ')}
              </p>
            </Card>
          )}
          <Card title="Datos">
            <DefinitionList
              cols={1}
              items={[
                ['Fecha de emisión', fmtDate(quote.issueDate)],
                ['Válido hasta', <span className={expired && quote.status !== 'APROBADO' ? 'font-medium text-red-600' : ''}>{fmtDate(quote.validUntil)}</span>],
                ['Enviado', quote.sentAt ? fmtDateTime(quote.sentAt) : 'No'],
                ['Visto por el cliente', quote.viewedAt ? fmtDateTime(quote.viewedAt) : '—'],
              ]}
            />
          </Card>
          {quote.decidedAt && (
            <Card title={quote.status === 'APROBADO' ? 'Aceptación' : 'Decisión del cliente'}>
              <DefinitionList
                cols={1}
                items={[
                  ['Resultado', <Badge tone={QUOTE_STATUS_TONE[quote.status]}>{QUOTE_STATUS[quote.status]}</Badge>],
                  ['Fecha', fmtDateTime(quote.decidedAt)],
                  ['Canal', quote.decisionChannel ? DECISION_CHANNEL[quote.decisionChannel] : '—'],
                  ['Nombre', quote.decisionName ?? '—'],
                  ...(quote.decisionComment ? ([['Comentario', quote.decisionComment]] as [string, string][]) : []),
                  ...(quote.decisionIp ? ([['IP', quote.decisionIp]] as [string, string][]) : []),
                ]}
              />
            </Card>
          )}
          {quote.invoices.length > 0 && (
            <Card title="Facturas">
              <ul className="space-y-1 text-sm">
                {quote.invoices.map((i) => (
                  <li key={i.id} className="flex items-center justify-between">
                    <Link to={`/facturas/${i.id}`} className="link">
                      {i.number ?? 'Borrador'}
                    </Link>
                    <span className="flex items-center gap-2">
                      {fmtMoney(i.total)} <Badge tone={INVOICE_STATUS_TONE[i.status]}>{INVOICE_STATUS[i.status]}</Badge>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Trazabilidad">
            <ol className="relative space-y-3 border-l border-slate-200 pl-4 text-sm">
              {quote.events.map((e) => (
                <li key={e.id}>
                  <span className="absolute -left-1.5 mt-1.5 size-3 rounded-full border-2 border-white bg-action-500" />
                  <p className="font-medium">{QUOTE_EVENT[e.type] ?? e.type}</p>
                  <p className="text-xs text-slate-500">
                    {fmtDateTime(e.createdAt)} · {e.user?.name ?? e.actorName ?? 'Cliente'}
                    {e.channel && ` · ${DECISION_CHANNEL[e.channel]}`}
                    {e.ip && ` · IP ${e.ip}`}
                  </p>
                  {e.comment && <p className="text-xs text-slate-600">{e.comment}</p>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>

      <SendQuoteModal open={sending} onClose={() => setSending(false)} quote={quote} />
      <DecisionModal decision={deciding} onClose={() => setDeciding(null)} quote={quote} />
    </>
  );
}

/** Desglose por tipo de IVA calculado a partir de las líneas guardadas (solo lectura). */
function breakdownOf(lines: QuoteDetail['lines'], globalDiscountPct: number) {
  return previewTotals(lines.map(toDraft), globalDiscountPct).breakdown;
}

function ReadOnlyLines({ lines }: { lines: QuoteDetail['lines'] }) {
  return (
    <DataTable
      rows={lines}
      rowKey={(l) => l.id}
      empty={<p className="p-4 text-center text-sm text-slate-500">Sin conceptos</p>}
      columns={[
        { header: 'Tipo', cell: (l) => <span className="text-xs text-slate-500">{LINE_TYPE[l.type]}</span> },
        { header: 'Concepto', cell: (l) => <>{l.description}{l.product && <span className="ml-1 font-mono text-xs text-slate-400">{l.product.code}</span>}</> },
        { header: 'Cant.', align: 'right', cell: (l) => fmtQty(l.quantity) },
        { header: 'Precio', align: 'right', cell: (l) => fmtMoney(l.unitPrice) },
        { header: 'Dto.', align: 'right', cell: (l) => (l.discountPct ? `${l.discountPct} %` : '') },
        { header: 'IVA', align: 'right', cell: (l) => `${l.taxRate} %` },
        { header: 'Base', align: 'right', cell: (l) => <span className="font-medium">{fmtMoney(l.lineBase)}</span> },
      ]}
    />
  );
}

function SendQuoteModal({ open, onClose, quote }: { open: boolean; onClose: () => void; quote: QuoteDetail }) {
  const [sendEmail, setSendEmail] = useState(true);
  const send = useAction(() => api.post(`/quotes/${quote.id}/send`, { sendEmail }), {
    success: sendEmail ? 'Presupuesto enviado al cliente' : 'Presupuesto marcado como entregado',
    invalidate: [['quote', quote.id], ['quotes'], ['ticket']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Enviar presupuesto ${quote.number}`}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="success" icon={<Send className="size-4" />} loading={send.isPending} onClick={() => send.mutate()}>
            Enviar
          </Button>
        </>
      }
    >
      <p className="text-sm text-slate-600">
        Total <strong>{fmtMoney(quote.total)}</strong>, válido hasta el {fmtDate(quote.validUntil)}. Una vez enviado ya no podrá modificarse salvo que se reabra.
      </p>
      <div className="mt-3">
        <Checkbox
          label={quote.client.email ? `Notificar al cliente (${quote.client.email}) con el PDF adjunto` : 'Notificar al cliente (sin correo registrado: solo canales disponibles)'}
          checked={sendEmail}
          onChange={(e) => setSendEmail(e.target.checked)}
        />
        <p className="mt-2 text-xs text-slate-500">
          El cliente podrá aceptarlo o rechazarlo desde su portal o con el número de reparación y su código de seguimiento. Desmarque la opción si lo entrega en mano.
        </p>
      </div>
    </Modal>
  );
}

function DecisionModal({ decision, onClose, quote }: { decision: null | 'APROBADO' | 'RECHAZADO'; onClose: () => void; quote: QuoteDetail }) {
  const toast = useToast();
  const [form, setForm] = useState({ channel: 'PRESENCIAL', name: '', comment: '' });
  useEffect(() => {
    if (decision) setForm({ channel: 'PRESENCIAL', name: quote.client.contactPerson ?? quote.client.name, comment: '' });
  }, [decision, quote]);
  const decide = useAction(() => api.post(`/quotes/${quote.id}/decision`, { decision, ...form, comment: form.comment || null }), {
    invalidate: [['quote', quote.id], ['quotes'], ['ticket']],
    onSuccess: () => {
      toast.success(decision === 'APROBADO' ? 'Aceptación registrada' : 'Rechazo registrado');
      onClose();
    },
  });
  if (!decision) return null;
  const approve = decision === 'APROBADO';
  return (
    <Modal
      open
      onClose={onClose}
      title={approve ? 'Registrar aceptación del cliente' : 'Registrar rechazo del cliente'}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant={approve ? 'success' : 'danger'} loading={decide.isPending} onClick={() => decide.mutate()}>
            {approve ? 'Confirmar aceptación' : 'Confirmar rechazo'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-sm text-slate-600">
          Use esta opción cuando el cliente comunique su decisión fuera del portal. Quedará registrado el canal, la persona y el usuario que lo anota.
        </p>
        <Select label="Canal" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })} options={['PRESENCIAL', 'TELEFONO', 'EMAIL'].map((v) => ({ value: v, label: DECISION_CHANNEL[v]! }))} />
        <Input label="Nombre de quien decide" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={decide.fieldErrors.name} />
        <Textarea label={approve ? 'Comentario' : 'Motivo del rechazo'} value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} />
        {approve && quote.ticket && <p className="text-xs text-slate-500">La reparación {quote.ticket.number} pasará a «Presupuesto aprobado» y se avisará al técnico asignado.</p>}
      </div>
    </Modal>
  );
}
