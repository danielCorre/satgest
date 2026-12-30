import { useQuery } from '@tanstack/react-query';
import { Banknote, CloudUpload, Download, FileCode, FileSpreadsheet, FileText, Mail, Plus, Save, Stamp, Trash, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useConfirm, useToast } from '@/components/feedback';
import { ClientFormModal, ClientPicker, type Client } from '@/components/forms';
import { LinesEditor, previewTotals, toDraft, toPayload, TotalsBox, type LineDraft } from '@/components/LinesEditor';
import { Alert, Badge, Button, Card, Checkbox, DataTable, DefinitionList, ErrorState, Input, Loading, Modal, PageHeader, Pagination, SearchInput, Select, StatCard, Textarea } from '@/components/ui';
import { api, download, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, isOverdue, toInputDate } from '@/lib/format';
import { useAction, useUrlFilters } from '@/lib/hooks';
import { INVOICE_STATUS, INVOICE_STATUS_TONE, INVOICE_TYPE, LINE_TYPE, PAYMENT_METHOD, PAYMENT_STATUS, PAYMENT_STATUS_TONE, VERIFACTU_STATUS, options } from '@/lib/labels';
import { useSettings } from '@/lib/queries';

const SIMPLIFIED_LIMIT = 400;

interface InvoiceRow {
  id: string;
  number: string | null;
  type: string;
  status: string;
  paymentStatus: string;
  issueDate: string | null;
  dueDate: string | null;
  customerName: string;
  customerTaxId: string | null;
  total: number;
  paidAmount: number;
  createdAt: string;
  ticket: { id: string; number: string } | null;
  client: { id: string; code: string };
}

// ───────────────────────── Listado ─────────────────────────

const DEFAULTS = { q: '', status: '', paymentStatus: '', type: '', from: '', to: '', overdue: '', page: '1' };

export function InvoicesPage() {
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { filters: f, setFilter } = useUrlFilters(DEFAULTS);
  const [creating, setCreating] = useState(false);
  const params = { q: f.q, status: f.status, paymentStatus: f.paymentStatus, type: f.type, from: f.from, to: f.to, overdue: f.overdue, page: f.page, pageSize: 25 };
  const list = useQuery({ queryKey: ['invoices', params], queryFn: () => api.get<Paged<InvoiceRow> & { sums: { total: number; paid: number; taxBase: number; pending: number } }>('/invoices', params) });
  const sums = list.data?.sums;

  return (
    <>
      <PageHeader
        title="Facturación"
        subtitle="Facturas, rectificativas y cobros"
        actions={
          <>
            <Button icon={<FileSpreadsheet className="size-4" />} onClick={() => download('/invoices', { ...params, export: 'xlsx' }).catch(toast.error)}>
              Excel
            </Button>
            <Button icon={<Download className="size-4" />} onClick={() => download('/invoices', { ...params, export: 'csv' }).catch(toast.error)}>
              CSV
            </Button>
            {can('invoices.create') && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                Nueva factura
              </Button>
            )}
          </>
        }
      />
      {sums && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Facturado (filtro actual, con IVA)" value={fmtMoney(sums.total)} hint="Neto de rectificativas" tone="navy" />
          <StatCard label="Base imponible" value={fmtMoney(sums.taxBase)} tone="gray" />
          <StatCard label="Cobrado" value={fmtMoney(sums.paid)} tone="green" />
          <StatCard label="Pendiente de cobro" value={fmtMoney(sums.pending)} tone={sums.pending > 0 ? 'orange' : 'green'} onClick={() => setFilter({ paymentStatus: 'PENDIENTE,PARCIAL', status: 'EMITIDA' })} />
        </div>
      )}
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-6">
        <SearchInput className="lg:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Número, cliente, NIF o reparación…" />
        <Select value={f.status} onChange={(e) => setFilter({ status: e.target.value })} placeholder="Todos los estados" options={options(INVOICE_STATUS)} />
        <Select
          value={f.paymentStatus}
          onChange={(e) => setFilter({ paymentStatus: e.target.value })}
          placeholder="Cualquier cobro"
          options={[...options(PAYMENT_STATUS), { value: 'PENDIENTE,PARCIAL', label: 'Pendiente o parcial' }]}
        />
        <Select value={f.type} onChange={(e) => setFilter({ type: e.target.value })} placeholder="Todos los tipos" options={options(INVOICE_TYPE)} />
        <Checkbox label="Solo vencidas" checked={f.overdue === 'true'} onChange={(e) => setFilter({ overdue: e.target.checked ? 'true' : '' })} />
        <input type="date" className="input" value={f.from} onChange={(e) => setFilter({ from: e.target.value })} aria-label="Desde" title="Fecha de expedición desde" />
        <input type="date" className="input" value={f.to} onChange={(e) => setFilter({ to: e.target.value })} aria-label="Hasta" title="Fecha de expedición hasta" />
      </div>
      <div className="card">
        {list.isError ? (
          <ErrorState error={list.error} retry={list.refetch} />
        ) : (
          <DataTable
            rows={list.data?.items}
            loading={list.isLoading}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/facturas/${r.id}`)}
            columns={[
              { header: 'Número', cell: (r) => (r.number ? <span className="font-semibold text-action-700">{r.number}</span> : <span className="text-slate-400 italic">Borrador</span>) },
              { header: 'Tipo', cell: (r) => <span className="text-xs">{INVOICE_TYPE[r.type]}</span> },
              { header: 'Fecha', cell: (r) => fmtDate(r.issueDate ?? r.createdAt) },
              { header: 'Cliente', cell: (r) => <>{r.customerName}{r.customerTaxId && <span className="block text-xs text-slate-500">{r.customerTaxId}</span>}</> },
              { header: 'Reparación', cell: (r) => r.ticket?.number ?? '—' },
              { header: 'Estado', cell: (r) => <Badge tone={INVOICE_STATUS_TONE[r.status]}>{INVOICE_STATUS[r.status]}</Badge> },
              { header: 'Cobro', cell: (r) => (r.status !== 'EMITIDA' ? '—' : r.total < 0 ? <Badge tone="violet">Abono</Badge> : <Badge tone={PAYMENT_STATUS_TONE[r.paymentStatus]}>{PAYMENT_STATUS[r.paymentStatus]}</Badge>) },
              {
                header: 'Vencimiento',
                cell: (r) => <span className={r.status === 'EMITIDA' && r.total > 0 && r.paymentStatus !== 'PAGADA' && isOverdue(r.dueDate) ? 'font-medium text-red-600' : ''}>{fmtDate(r.dueDate)}</span>,
              },
              { header: 'Total', align: 'right', cell: (r) => <span className="font-medium">{fmtMoney(r.total)}</span> },
            ]}
          />
        )}
        {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
      <NewInvoiceModal open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function NewInvoiceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [client, setClient] = useState<Pick<Client, 'id' | 'name' | 'code'> | null>(null);
  const [type, setType] = useState('ORDINARIA');
  const [newClient, setNewClient] = useState(false);
  const create = useAction(() => api.post<{ id: string }>('/invoices', { clientId: client!.id, type, lines: [] }), {
    invalidate: [['invoices']],
    success: 'Borrador de factura creado',
    onSuccess: (inv) => navigate(`/facturas/${inv.id}`),
  });
  return (
    <>
      <Modal
        open={open && !newClient}
        onClose={onClose}
        title="Nueva factura"
        footer={
          <>
            <Button onClick={onClose}>Cancelar</Button>
            <Button variant="primary" disabled={!client} loading={create.isPending} onClick={() => create.mutate()}>
              Crear borrador
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          <p className="text-sm text-slate-600">
            Para facturar una reparación o un presupuesto aceptado, hágalo desde su ficha: los conceptos se copiarán automáticamente.
          </p>
          <ClientPicker value={client} onChange={setClient} onCreate={() => setNewClient(true)} />
          <Select
            label="Tipo de factura"
            value={type}
            onChange={(e) => setType(e.target.value)}
            options={[
              { value: 'ORDINARIA', label: 'Factura completa (con NIF y domicilio del cliente)' },
              { value: 'SIMPLIFICADA', label: `Factura simplificada (tique, hasta ${SIMPLIFIED_LIMIT} €)` },
            ]}
          />
        </div>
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

// ───────────────────────── Ficha ─────────────────────────

interface InvoiceDetail {
  id: string;
  type: string;
  status: string;
  series: string;
  number: string | null;
  issueDate: string | null;
  dueDate: string | null;
  customerName: string;
  customerTaxId: string | null;
  customerAddress: string | null;
  customerPostalCode: string | null;
  customerCity: string | null;
  customerProvince: string | null;
  customerEmail: string | null;
  globalDiscountPct: number;
  subtotal: number;
  discountTotal: number;
  taxBase: number;
  taxTotal: number;
  total: number;
  paidAmount: number;
  paymentStatus: string;
  paymentMethod: string | null;
  notes: string | null;
  rectificationReason: string | null;
  issuedAt: string | null;
  createdAt: string;
  vfStatus: string;
  vfHash: string | null;
  vfPrevHash: string | null;
  vfGeneratedAt: string | null;
  vfInvoiceTypeCode: string | null;
  vfQrUrl: string | null;
  vfResponse: string | null;
  verifactuSubmissionConfigured: boolean;
  client: Client;
  ticket: { id: string; number: string; status: string } | null;
  quote: { id: string; number: string } | null;
  lines: { id: string; type: string; productId: string | null; description: string; quantity: number; unitPrice: number; discountPct: number; taxRate: number; lineBase: number; product: { code: string; name: string } | null }[];
  payments: { id: string; amount: number; method: string; paidAt: string; reference: string | null; notes: string | null; user: { name: string } }[];
  rectifiedInvoice: { id: string; number: string; issueDate: string; total: number } | null;
  rectifications: { id: string; number: string | null; status: string; total: number }[];
  createdBy: { name: string };
  issuedBy: { name: string } | null;
}

export function InvoiceDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const settings = useSettings();
  const q = useQuery({ queryKey: ['invoice', id], queryFn: () => api.get<InvoiceDetail>(`/invoices/${id}`) });
  const inv = q.data;
  const editable = inv?.status === 'BORRADOR' && can('invoices.create');

  const [lines, setLines] = useState<LineDraft[]>([]);
  const [meta, setMeta] = useState({ type: 'ORDINARIA', dueDate: '', paymentMethod: '', globalDiscountPct: '0', notes: '', rectificationReason: '' });
  const [dirty, setDirty] = useState(false);
  const [modal, setModal] = useState<null | 'issue' | 'payment' | 'rectify'>(null);

  useEffect(() => {
    if (!inv) return;
    setLines(inv.lines.map(toDraft));
    setMeta({
      type: inv.type,
      dueDate: toInputDate(inv.dueDate),
      paymentMethod: inv.paymentMethod ?? '',
      globalDiscountPct: String(inv.globalDiscountPct),
      notes: inv.notes ?? '',
      rectificationReason: inv.rectificationReason ?? '',
    });
    setDirty(false);
  }, [inv]);

  const totals = useMemo(() => previewTotals(lines, Number(meta.globalDiscountPct.replace(',', '.')) || 0), [lines, meta.globalDiscountPct]);
  const patch = (p: Partial<typeof meta>) => {
    setMeta((m) => ({ ...m, ...p }));
    setDirty(true);
  };

  const save = useAction(
    () =>
      api.put(`/invoices/${id}`, {
        type: meta.type === 'RECTIFICATIVA' ? 'ORDINARIA' : meta.type,
        dueDate: meta.dueDate || null,
        paymentMethod: meta.paymentMethod || null,
        globalDiscountPct: Number(meta.globalDiscountPct.replace(',', '.')) || 0,
        notes: meta.notes || null,
        rectificationReason: meta.rectificationReason || null,
        lines: toPayload(lines),
      }),
    { success: 'Borrador guardado', invalidate: [['invoice', id], ['invoices']] },
  );
  const remove = useAction(() => api.del(`/invoices/${id}`), { success: 'Borrador eliminado', invalidate: [['invoices']], onSuccess: () => navigate('/facturas') });
  const send = useAction(() => api.post(`/invoices/${id}/send`), { success: 'Factura enviada al cliente' });
  const delPayment = useAction((pid: string) => api.del(`/invoices/${id}/payments/${pid}`), { success: 'Cobro anulado', invalidate: [['invoice', id], ['invoices']] });
  const submitVf = useAction(() => api.post<{ sent: number; status?: string; csv?: string }>('/invoices/verifactu/submit'), {
    success: (r) => (r.sent ? `${r.sent} registro(s) remitidos a la AEAT · ${r.status ?? ''}` : 'No había registros pendientes'),
    invalidate: [['invoice', id], ['invoices']],
  });

  if (q.isLoading) return <Loading />;
  if (q.isError || !inv) return <ErrorState error={q.error} retry={q.refetch} />;

  const pending = inv.total > 0 ? Math.round((inv.total - inv.paidAmount) * 100) / 100 : 0;
  const isRect = inv.type === 'RECTIFICATIVA';
  const missingFiscal = meta.type === 'ORDINARIA' && (!inv.client.taxId || !inv.client.address);
  const title = inv.number ? `${INVOICE_TYPE[inv.type]} ${inv.number}` : `Borrador de ${INVOICE_TYPE[inv.type]!.toLowerCase()}`;

  return (
    <>
      <PageHeader
        back={<Link to="/facturas" className="link text-sm">← Facturación</Link>}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {title}
            <Badge tone={INVOICE_STATUS_TONE[inv.status]}>{INVOICE_STATUS[inv.status]}</Badge>
            {inv.status === 'EMITIDA' && (inv.total < 0 ? <Badge tone="violet">Abono</Badge> : <Badge tone={PAYMENT_STATUS_TONE[inv.paymentStatus]}>{PAYMENT_STATUS[inv.paymentStatus]}</Badge>)}
          </span>
        }
        subtitle={`${inv.customerName}${inv.issuedAt ? ` · emitida el ${fmtDateTime(inv.issuedAt)} por ${inv.issuedBy?.name ?? '—'}` : ` · creado por ${inv.createdBy.name}`}`}
        actions={
          <>
            <a href={`/api/invoices/${inv.id}/pdf`} target="_blank" rel="noreferrer">
              <Button icon={<FileText className="size-4" />}>{inv.status === 'BORRADOR' ? 'Vista previa' : 'PDF'}</Button>
            </a>
            {editable && (
              <>
                <Button
                  variant="danger"
                  icon={<Trash className="size-4" />}
                  onClick={async () => {
                    const r = await confirm({ title: 'Eliminar borrador', message: 'El borrador no tiene número asignado y puede eliminarse sin afectar a la numeración.', confirmLabel: 'Eliminar', danger: true });
                    if (r.confirmed) remove.mutate();
                  }}
                >
                  Eliminar
                </Button>
                <Button variant="primary" icon={<Save className="size-4" />} disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
                  Guardar
                </Button>
              </>
            )}
            {inv.status === 'BORRADOR' && can('invoices.issue') && (
              <Button variant="success" icon={<Stamp className="size-4" />} disabled={dirty || inv.lines.length === 0} title={dirty ? 'Guarde los cambios antes de emitir' : undefined} onClick={() => setModal('issue')}>
                Emitir factura
              </Button>
            )}
            {inv.status !== 'BORRADOR' && (can('invoices.create') || can('invoices.issue')) && (
              <Button icon={<Mail className="size-4" />} loading={send.isPending} onClick={() => send.mutate()}>
                Enviar por correo
              </Button>
            )}
            {inv.status === 'EMITIDA' && can('invoices.payments') && pending > 0 && (
              <Button variant="success" icon={<Banknote className="size-4" />} onClick={() => setModal('payment')}>
                Registrar cobro
              </Button>
            )}
            {inv.status === 'EMITIDA' && !isRect && can('invoices.issue') && (
              <Button icon={<Undo2 className="size-4" />} onClick={() => setModal('rectify')}>
                Rectificar
              </Button>
            )}
          </>
        }
      />

      {dirty && <Alert tone="orange" className="mb-4">Hay cambios sin guardar.</Alert>}
      {inv.status === 'BORRADOR' && (
        <Alert tone="blue" className="mb-4">
          Borrador sin valor fiscal: el número correlativo y la huella se asignan al emitir. Tras la emisión la factura no puede modificarse; las correcciones se hacen con una factura rectificativa.
        </Alert>
      )}
      {editable && missingFiscal && (
        <Alert tone="orange" className="mb-4" title="Faltan datos fiscales del cliente">
          Para una factura completa se necesitan el NIF y el domicilio del cliente.{' '}
          <Link className="link" to={`/clientes/${inv.client.id}`}>
            Completar la ficha del cliente
          </Link>{' '}
          o cambie el tipo a factura simplificada.
        </Alert>
      )}
      {editable && meta.type === 'SIMPLIFICADA' && totals.total > SIMPLIFIED_LIMIT && (
        <Alert tone="red" className="mb-4">Las facturas simplificadas no pueden superar {SIMPLIFIED_LIMIT} € con IVA. Cambie el tipo a factura completa.</Alert>
      )}
      {inv.status === 'ANULADA' && <Alert tone="red" className="mb-4">Factura anulada por una rectificativa total.</Alert>}

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          {editable && (
            <Card title="Datos de la factura">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {isRect ? (
                  <Input label="Tipo" value="Rectificativa" disabled />
                ) : (
                  <Select label="Tipo" value={meta.type} onChange={(e) => patch({ type: e.target.value })} options={[{ value: 'ORDINARIA', label: 'Factura completa' }, { value: 'SIMPLIFICADA', label: 'Simplificada' }]} />
                )}
                <Select label="Forma de pago" value={meta.paymentMethod} onChange={(e) => patch({ paymentMethod: e.target.value })} placeholder="Sin indicar" options={options(PAYMENT_METHOD)} />
                <Input label="Vencimiento" type="date" value={meta.dueDate} onChange={(e) => patch({ dueDate: e.target.value })} hint={`Vacío: ${settings.data?.paymentTermsDays ?? 0} días desde la emisión`} />
                <Input label="Descuento global (%)" inputMode="decimal" value={meta.globalDiscountPct} onChange={(e) => patch({ globalDiscountPct: e.target.value })} error={save.fieldErrors.globalDiscountPct} />
                {isRect && (
                  <Textarea wrapperClassName="sm:col-span-2 lg:col-span-4" label="Motivo de la rectificación" required rows={2} value={meta.rectificationReason} onChange={(e) => patch({ rectificationReason: e.target.value })} />
                )}
              </div>
            </Card>
          )}
          <Card title="Conceptos" bodyClassName="p-0">
            {editable ? (
              <div className="p-3">
                {isRect && <p className="mb-2 text-xs text-slate-500">En una rectificativa, use cantidades negativas para abonar importes de la factura original.</p>}
                <LinesEditor
                  lines={lines}
                  onChange={(l) => {
                    setLines(l);
                    setDirty(true);
                  }}
                  defaultTax={settings.data?.defaultTaxRate ?? 21}
                />
              </div>
            ) : (
              <DataTable
                rows={inv.lines}
                rowKey={(l) => l.id}
                columns={[
                  { header: 'Tipo', cell: (l) => <span className="text-xs text-slate-500">{LINE_TYPE[l.type]}</span> },
                  { header: 'Concepto', cell: (l) => l.description },
                  { header: 'Cant.', align: 'right', cell: (l) => fmtQty(l.quantity) },
                  { header: 'Precio', align: 'right', cell: (l) => fmtMoney(l.unitPrice) },
                  { header: 'Dto.', align: 'right', cell: (l) => (l.discountPct ? `${l.discountPct} %` : '') },
                  { header: 'IVA', align: 'right', cell: (l) => `${l.taxRate} %` },
                  { header: 'Base', align: 'right', cell: (l) => <span className="font-medium">{fmtMoney(l.lineBase)}</span> },
                ]}
              />
            )}
            <div className="border-t border-slate-100 p-4">
              <TotalsBox
                totals={
                  editable
                    ? totals
                    : {
                        subtotal: inv.subtotal,
                        discount: inv.discountTotal,
                        taxBase: inv.taxBase,
                        taxTotal: inv.taxTotal,
                        total: inv.total,
                        breakdown: previewTotals(inv.lines.map(toDraft), inv.globalDiscountPct).breakdown,
                        lineBases: [],
                      }
                }
              />
            </div>
          </Card>
          <Card title="Observaciones">
            {editable ? (
              <Textarea rows={3} value={meta.notes} onChange={(e) => patch({ notes: e.target.value })} placeholder="Texto que se imprimirá en la factura" />
            ) : (
              <p className="text-sm whitespace-pre-line text-slate-700">{inv.notes || '—'}</p>
            )}
          </Card>
          {inv.status !== 'BORRADOR' && inv.total < 0 && (
            <Alert tone="blue">
              Factura de abono por {fmtMoney(-inv.total)}. La devolución o compensación al cliente se gestiona fuera de este registro de cobros (transferencia, efectivo o descuento en una próxima factura).
            </Alert>
          )}
          {inv.status !== 'BORRADOR' && inv.total >= 0 && (
            <Card title="Cobros" actions={<span className="text-sm text-slate-500">Pendiente: <strong className={pending > 0 ? 'text-orange-600' : 'text-emerald-600'}>{fmtMoney(pending)}</strong></span>} bodyClassName="p-0">
              <DataTable
                rows={inv.payments}
                rowKey={(p) => p.id}
                empty={<p className="p-4 text-center text-sm text-slate-500">Sin cobros registrados</p>}
                columns={[
                  { header: 'Fecha', cell: (p) => fmtDate(p.paidAt) },
                  { header: 'Forma de pago', cell: (p) => PAYMENT_METHOD[p.method] },
                  { header: 'Referencia', cell: (p) => <>{p.reference ?? '—'}{p.notes && <span className="block text-xs text-slate-500">{p.notes}</span>}</> },
                  { header: 'Registrado por', cell: (p) => p.user.name },
                  { header: 'Importe', align: 'right', cell: (p) => <span className="font-medium">{fmtMoney(p.amount)}</span> },
                  {
                    header: '',
                    align: 'right',
                    cell: (p) =>
                      can('invoices.issue') && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            const r = await confirm({ title: 'Anular cobro', message: `Se anulará el cobro de ${fmtMoney(p.amount)} del ${fmtDate(p.paidAt)}. Quedará registrado en la auditoría.`, confirmLabel: 'Anular cobro', danger: true });
                            if (r.confirmed) delPayment.mutate(p.id);
                          }}
                        >
                          Anular
                        </Button>
                      ),
                  },
                ]}
              />
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card title="Cliente">
            <Link to={`/clientes/${inv.client.id}`} className="link font-medium">
              {inv.customerName}
            </Link>
            <p className="text-sm text-slate-600">{inv.customerTaxId ?? <span className="text-orange-600">Sin NIF</span>}</p>
            <p className="text-sm text-slate-500">{[inv.customerAddress, [inv.customerPostalCode, inv.customerCity].filter(Boolean).join(' '), inv.customerProvince].filter(Boolean).join(', ') || 'Sin domicilio'}</p>
            {inv.status === 'BORRADOR' && <p className="mt-1 text-xs text-slate-400">Los datos fiscales se fijan al emitir, a partir de la ficha del cliente.</p>}
          </Card>
          <Card title="Datos">
            <DefinitionList
              cols={1}
              items={[
                ['Serie', inv.series],
                ['Fecha de expedición', fmtDate(inv.issueDate)],
                ['Vencimiento', <span className={inv.status === 'EMITIDA' && pending > 0 && isOverdue(inv.dueDate) ? 'font-medium text-red-600' : ''}>{fmtDate(inv.dueDate)}</span>],
                ['Forma de pago', inv.paymentMethod ? PAYMENT_METHOD[inv.paymentMethod] : '—'],
                ...(inv.ticket ? ([['Reparación', <Link className="link" to={`/tickets/${inv.ticket.id}?tab=economico`}>{inv.ticket.number}</Link>]] as [string, ReactNode][]) : []),
                ...(inv.quote ? ([['Presupuesto', <Link className="link" to={`/presupuestos/${inv.quote.id}`}>{inv.quote.number}</Link>]] as [string, ReactNode][]) : []),
                ...(inv.rectifiedInvoice
                  ? ([['Rectifica a', <Link className="link" to={`/facturas/${inv.rectifiedInvoice.id}`}>{inv.rectifiedInvoice.number} ({fmtDate(inv.rectifiedInvoice.issueDate)})</Link>]] as [string, ReactNode][])
                  : []),
                ...(inv.rectificationReason && !editable ? ([['Motivo', inv.rectificationReason]] as [string, ReactNode][]) : []),
              ]}
            />
          </Card>
          {inv.rectifications.length > 0 && (
            <Card title="Rectificativas">
              <ul className="space-y-1 text-sm">
                {inv.rectifications.map((r) => (
                  <li key={r.id} className="flex justify-between">
                    <Link className="link" to={`/facturas/${r.id}`}>
                      {r.number ?? 'Borrador'}
                    </Link>
                    <span>
                      {fmtMoney(r.total)} <Badge tone={INVOICE_STATUS_TONE[r.status]}>{INVOICE_STATUS[r.status]}</Badge>
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {inv.status !== 'BORRADOR' && (
            <Card title="Registro de facturación (VeriFactu)">
              <DefinitionList
                cols={1}
                items={[
                  ['Estado', VERIFACTU_STATUS[inv.vfStatus] ?? inv.vfStatus],
                  ['Tipo AEAT', inv.vfInvoiceTypeCode ?? '—'],
                  ['Huella', <code className="text-[11px] break-all">{inv.vfHash ?? '—'}</code>],
                  ['Huella anterior', <code className="text-[11px] break-all">{inv.vfPrevHash ?? 'Primer registro'}</code>],
                  ['Generado', inv.vfGeneratedAt ?? '—'],
                ]}
              />
              {inv.vfQrUrl && (
                <a className="link mt-2 block text-xs break-all" href={inv.vfQrUrl} target="_blank" rel="noreferrer">
                  URL de cotejo (código QR)
                </a>
              )}
              {inv.vfResponse && <pre className="mt-2 max-h-32 overflow-auto rounded bg-slate-50 p-2 text-[11px] whitespace-pre-wrap">{inv.vfResponse}</pre>}
              {can('invoices.issue') && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {inv.vfHash && (
                    <Button size="sm" icon={<FileCode className="size-4" />} onClick={() => download(`/invoices/${inv.id}/verifactu.xml`).catch(toast.error)}>
                      XML del registro
                    </Button>
                  )}
                  {inv.vfStatus === 'PENDIENTE' && inv.verifactuSubmissionConfigured && (
                    <Button size="sm" variant="primary" icon={<CloudUpload className="size-4" />} loading={submitVf.isPending} onClick={() => submitVf.mutate()}>
                      Remitir pendientes a la AEAT
                    </Button>
                  )}
                </div>
              )}
              {inv.vfStatus === 'PENDIENTE' && !inv.verifactuSubmissionConfigured && (
                <p className="mt-2 text-xs text-slate-500">
                  El envío automático a la AEAT requiere configurar el certificado electrónico (VERIFACTU_CERT_PATH). Consulte docs/INTEGRACIONES.md.
                </p>
              )}
            </Card>
          )}
        </div>
      </div>

      {modal === 'issue' && <IssueModal inv={inv} onClose={() => setModal(null)} />}
      {modal === 'payment' && <PaymentModal inv={inv} pending={pending} onClose={() => setModal(null)} />}
      {modal === 'rectify' && <RectifyModal inv={inv} onClose={() => setModal(null)} />}
    </>
  );
}

function IssueModal({ inv, onClose }: { inv: InvoiceDetail; onClose: () => void }) {
  const [issueDate, setIssueDate] = useState(toInputDate(new Date()));
  const [sendEmail, setSendEmail] = useState(Boolean(inv.client.email));
  const issue = useAction(() => api.post<{ number: string }>(`/invoices/${inv.id}/issue`, { issueDate, sendEmail }), {
    success: (r) => `Factura ${r.number} emitida`,
    invalidate: [['invoice', inv.id], ['invoices'], ['ticket']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="Emitir factura"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="success" icon={<Stamp className="size-4" />} loading={issue.isPending} onClick={() => issue.mutate()}>
            Emitir {fmtMoney(inv.total)}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <p className="text-sm text-slate-600">
          Se asignará el siguiente número de la serie <strong>{inv.series}</strong> y se generará la huella encadenada del registro de facturación. La factura emitida no podrá modificarse ni eliminarse.
        </p>
        <Input label="Fecha de expedición" type="date" value={issueDate} max={toInputDate(new Date())} onChange={(e) => setIssueDate(e.target.value)} />
        <Checkbox label={inv.client.email ? `Enviar al cliente por correo (${inv.client.email})` : 'Notificar al cliente (sin correo registrado)'} checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} />
      </div>
    </Modal>
  );
}

function PaymentModal({ inv, pending, onClose }: { inv: InvoiceDetail; pending: number; onClose: () => void }) {
  const [form, setForm] = useState({ amount: String(pending), method: inv.paymentMethod ?? 'EFECTIVO', paidAt: toInputDate(new Date()), reference: '', notes: '' });
  const pay = useAction(
    () => api.post(`/invoices/${inv.id}/payments`, { ...form, amount: Number(form.amount.replace(',', '.')), reference: form.reference || null, notes: form.notes || null }),
    { success: 'Cobro registrado', invalidate: [['invoice', inv.id], ['invoices'], ['ticket']], onSuccess: onClose },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title="Registrar cobro"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="success" loading={pay.isPending} onClick={() => pay.mutate()}>
            Registrar
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Importe (€)" inputMode="decimal" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} error={pay.fieldErrors.amount} hint={`Pendiente: ${fmtMoney(pending)}`} />
        <Select label="Forma de pago" value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })} options={options(PAYMENT_METHOD)} />
        <Input label="Fecha" type="date" value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} />
        <Input label="Referencia" value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="Nº operación, recibo…" />
        <Input wrapperClassName="sm:col-span-2" label="Notas" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
      </div>
    </Modal>
  );
}

function RectifyModal({ inv, onClose }: { inv: InvoiceDetail; onClose: () => void }) {
  const navigate = useNavigate();
  const [reason, setReason] = useState('');
  const [full, setFull] = useState(true);
  const rect = useAction(() => api.post<{ id: string }>(`/invoices/${inv.id}/rectify`, { reason, full }), {
    success: 'Borrador de rectificativa creado',
    invalidate: [['invoice', inv.id], ['invoices']],
    onSuccess: (r) => navigate(`/facturas/${r.id}`),
  });
  return (
    <Modal
      open
      onClose={onClose}
      title={`Rectificar factura ${inv.number}`}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={rect.isPending} disabled={!reason.trim()} onClick={() => rect.mutate()}>
            Crear rectificativa
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Textarea label="Motivo de la rectificación" required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} error={rect.fieldErrors.reason} placeholder="Ej.: error en el precio del repuesto, devolución del cliente…" />
        <Select
          label="Alcance"
          value={full ? 'full' : 'partial'}
          onChange={(e) => setFull(e.target.value === 'full')}
          options={[
            { value: 'full', label: 'Rectificación total (abona todas las líneas; la original queda anulada al emitir)' },
            { value: 'partial', label: 'Rectificación parcial (indique solo las líneas a corregir)' },
          ]}
        />
        <p className="text-xs text-slate-500">Se creará un borrador de factura rectificativa (serie propia) que podrá revisar antes de emitirlo.</p>
      </div>
    </Modal>
  );
}
