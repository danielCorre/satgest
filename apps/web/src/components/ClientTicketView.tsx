import clsx from 'clsx';
import { Check, CircleCheck, Download, FileText, MessageSquare, Receipt, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { fmtDate, fmtDateTime, fmtMoney, fmtQty } from '@/lib/format';
import { INVOICE_TYPE, PAYMENT_STATUS, PAYMENT_STATUS_TONE, QUOTE_STATUS, QUOTE_STATUS_TONE, TICKET_STATUS_TONE, type TicketStatus } from '@/lib/labels';
import { fileUrl } from '@/lib/api';
import { Alert, Badge, Button, Card, Checkbox, DefinitionList, Input, Modal, Textarea } from './ui';

export interface PublicTicket {
  id: string;
  number: string;
  status: TicketStatus;
  statusLabel: string;
  receivedAt: string;
  estimatedDate: string | null;
  deliveredAt: string | null;
  problemDescription: string;
  publicNotes: string | null;
  accessoriesReceived: string | null;
  outcome: string | null;
  isWarranty: boolean;
  device: { id: string; category: string; brand: string | null; model: string | null; serialNumber: string | null };
  report: { diagnosis: string | null; solution: string | null; recommendations: string | null; finalResult: string | null } | null;
  history: { status: TicketStatus; label: string; at: string }[];
  activities: { id: string; type: string; content: string; at: string }[];
  attachments: { id: string; kind: string; filename: string; mimeType: string; caption: string | null }[];
  quotes: {
    id: string;
    number: string;
    status: string;
    issueDate: string;
    validUntil: string;
    taxBase: number;
    taxTotal: number;
    total: number;
    notes: string | null;
    decidedAt: string | null;
    decisionName: string | null;
    lines: { description: string; quantity: number; unitPrice: number; discountPct: number; taxRate: number; lineBase: number }[];
  }[];
  invoices: { id: string; number: string; type: string; issueDate: string; total: number; paymentStatus: string; dueDate: string | null }[];
  messages: { id: string; fromClient: boolean; body: string; at: string; author: string | null }[];
  warranty: { startDate: string; endDate: string; status: string; terms: string | null } | null;
}

/** Etapas simplificadas que ve el cliente. */
const STAGES: { label: string; statuses: TicketStatus[] }[] = [
  { label: 'Recibido', statuses: ['RECIBIDO', 'PENDIENTE_DIAGNOSTICO'] },
  { label: 'Diagnóstico', statuses: ['EN_DIAGNOSTICO', 'PENDIENTE_PRESUPUESTO'] },
  { label: 'Presupuesto', statuses: ['PRESUPUESTO_ENVIADO', 'PENDIENTE_APROBACION', 'PRESUPUESTO_APROBADO'] },
  { label: 'Reparación', statuses: ['PENDIENTE_REPUESTOS', 'EN_REPARACION', 'EN_PRUEBAS'] },
  { label: 'Listo', statuses: ['REPARADO', 'PENDIENTE_RECOGIDA', 'NO_REPARABLE'] },
  { label: 'Entregado', statuses: ['ENTREGADO'] },
];

export interface ClientActions {
  quotePdfUrl: (quoteId: string) => string;
  invoicePdfUrl?: (invoiceId: string) => string;
  decide: (quoteId: string, payload: { decision: 'APROBADO' | 'RECHAZADO'; name: string; comment: string | null; accept: boolean }) => Promise<unknown>;
  sendMessage: (body: string) => Promise<unknown>;
  showPhotos?: boolean;
}

export function ClientTicketView({ ticket: t, actions }: { ticket: PublicTicket; actions: ClientActions }) {
  const stageIdx = STAGES.findIndex((s) => s.statuses.includes(t.status));
  const cancelled = t.status === 'CANCELADO';
  const pendingQuotes = t.quotes.filter((q) => q.status === 'ENVIADO' || q.status === 'PENDIENTE_APROBACION');
  // Estados y actividad pública en una sola línea de tiempo (los cambios de estado ya figuran en el historial).
  const timeline = [
    ...t.history.map((h, i) => ({ key: `h${i}`, at: h.at, text: h.label, isStatus: true })),
    ...t.activities.filter((a) => a.type !== 'CAMBIO_ESTADO').map((a) => ({ key: a.id, at: a.at, text: a.content, isStatus: false })),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime() || Number(b.isStatus) - Number(a.isStatus));
  const photos = t.attachments.filter((a) => a.mimeType.startsWith('image/') && !a.kind.startsWith('FIRMA'));

  return (
    <div className="space-y-4">
      <div className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500">Reparación</p>
            <h1 className="text-xl font-semibold">{t.number}</h1>
            <p className="mt-1 text-sm text-slate-600">
              {t.device.category} · {[t.device.brand, t.device.model].filter(Boolean).join(' ')}
              {t.device.serialNumber && <span className="text-slate-400"> · S/N {t.device.serialNumber}</span>}
            </p>
          </div>
          <div className="text-right">
            <Badge tone={TICKET_STATUS_TONE[t.status]} className="text-sm">
              {t.statusLabel}
            </Badge>
            {t.isWarranty && (
              <p className="mt-1">
                <Badge tone="teal">En garantía</Badge>
              </p>
            )}
          </div>
        </div>
        {!cancelled && (
          <ol className="mt-6 grid grid-cols-6 gap-1" aria-label="Progreso de la reparación">
            {STAGES.map((s, i) => (
              <li key={s.label} className="flex flex-col items-center text-center">
                <div className={clsx('h-1.5 w-full rounded-full', i <= stageIdx ? 'bg-action-500' : 'bg-slate-200')} />
                <span className={clsx('mt-1.5 hidden text-xs sm:block', i === stageIdx ? 'font-semibold text-action-700' : i < stageIdx ? 'text-slate-600' : 'text-slate-400')}>{s.label}</span>
              </li>
            ))}
          </ol>
        )}
        {!cancelled && stageIdx >= 0 && (
          <p className="mt-2 text-xs text-slate-600 sm:hidden">
            Paso {stageIdx + 1} de {STAGES.length}: <b className="text-action-700">{STAGES[stageIdx].label}</b>
          </p>
        )}
        <div className="mt-5">
          <DefinitionList
            cols={3}
            items={[
              ['Fecha de entrada', fmtDate(t.receivedAt)],
              [t.deliveredAt ? 'Fecha de entrega' : 'Fecha estimada', t.deliveredAt ? fmtDate(t.deliveredAt) : fmtDate(t.estimatedDate)],
              ['Accesorios entregados', t.accessoriesReceived],
            ]}
          />
        </div>
        {t.status === 'PENDIENTE_RECOGIDA' && (
          <Alert tone="green" className="mt-4" title="Su equipo está listo para recoger">
            Recuerde traer el resguardo de depósito o un documento identificativo.
          </Alert>
        )}
        {t.publicNotes && (
          <Alert tone="blue" className="mt-4" title="Observaciones del servicio técnico">
            <p className="whitespace-pre-line">{t.publicNotes}</p>
          </Alert>
        )}
      </div>

      {pendingQuotes.length > 0 && (
        <Alert tone="orange" title="Tiene un presupuesto pendiente de aprobación">
          Revíselo y apruébelo o recházelo para que podamos continuar con la reparación.
        </Alert>
      )}

      {t.quotes.length > 0 && (
        <Card title="Presupuestos">
          <div className="space-y-4">
            {t.quotes.map((q) => (
              <QuoteBlock key={q.id} quote={q} actions={actions} />
            ))}
          </div>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card title="Avería declarada">
          <p className="whitespace-pre-line text-slate-700">{t.problemDescription}</p>
          {t.report && (t.report.diagnosis || t.report.solution) && (
            <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
              {t.report.diagnosis && (
                <div>
                  <p className="text-xs text-slate-500">Diagnóstico</p>
                  <p className="whitespace-pre-line">{t.report.diagnosis}</p>
                </div>
              )}
              {t.report.solution && (
                <div>
                  <p className="text-xs text-slate-500">Solución aplicada</p>
                  <p className="whitespace-pre-line">{t.report.solution}</p>
                </div>
              )}
              {t.report.recommendations && (
                <div>
                  <p className="text-xs text-slate-500">Recomendaciones</p>
                  <p className="whitespace-pre-line">{t.report.recommendations}</p>
                </div>
              )}
            </div>
          )}
        </Card>
        <Card title="Historial">
          <ol className="relative space-y-3 border-l border-slate-200 pl-4">
            {timeline.map((e, i) => (
              <li key={e.key} className="relative">
                <span className={clsx('absolute top-1 -left-[21px] size-2.5 rounded-full ring-4 ring-white', i === 0 ? 'bg-action-500' : e.isStatus ? 'bg-slate-400' : 'bg-slate-200')} />
                <p className={clsx('text-sm', e.isStatus ? 'font-medium text-slate-800' : 'text-slate-600', i === 0 && 'font-semibold')}>{e.text}</p>
                <p className="text-xs text-slate-500">{fmtDateTime(e.at)}</p>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      {actions.showPhotos && photos.length > 0 && (
        <Card title="Fotografías">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {photos.map((p) => (
              <a key={p.id} href={fileUrl(p.id)} target="_blank" rel="noreferrer" className="group block overflow-hidden rounded-md border border-slate-200">
                <img src={fileUrl(p.id)} alt={p.caption ?? p.filename} className="aspect-square w-full object-cover group-hover:opacity-90" loading="lazy" />
                {p.caption && <p className="truncate px-2 py-1 text-xs text-slate-600">{p.caption}</p>}
              </a>
            ))}
          </div>
        </Card>
      )}

      {t.invoices.length > 0 && (
        <Card title="Facturas">
          <ul className="divide-y divide-slate-100">
            {t.invoices.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="flex items-center gap-2">
                  <Receipt className="size-4 text-slate-400" />
                  <span className="font-medium">{i.number}</span>
                  <span className="text-slate-500">
                    {INVOICE_TYPE[i.type]} · {fmtDate(i.issueDate)}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-semibold">{fmtMoney(i.total)}</span>
                  {i.total < 0 ? <Badge tone="violet">Abono</Badge> : <Badge tone={PAYMENT_STATUS_TONE[i.paymentStatus]}>{PAYMENT_STATUS[i.paymentStatus]}</Badge>}
                  {actions.invoicePdfUrl && (
                    <a className="inline-flex items-center gap-1 text-sm link" href={actions.invoicePdfUrl(i.id)} target="_blank" rel="noreferrer">
                      <Download className="size-4" /> PDF
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {!actions.invoicePdfUrl && <p className="mt-2 text-xs text-slate-500">Puede descargar sus facturas desde el área de clientes o solicitarlas al servicio técnico.</p>}
        </Card>
      )}

      {t.warranty && (
        <Card title="Garantía">
          <div className="flex items-start gap-3">
            <ShieldCheck className="size-6 text-emerald-600" />
            <div>
              <p className="font-medium">
                Garantía hasta el {fmtDate(t.warranty.endDate)} {t.warranty.status !== 'ACTIVA' && <Badge tone="red">Anulada</Badge>}
              </p>
              {t.warranty.terms && <p className="mt-1 text-sm text-slate-600">{t.warranty.terms}</p>}
            </div>
          </div>
        </Card>
      )}

      <Messages ticket={t} send={actions.sendMessage} />
    </div>
  );
}

function QuoteBlock({ quote: q, actions }: { quote: PublicTicket['quotes'][number]; actions: ClientActions }) {
  const [mode, setMode] = useState<'APROBADO' | 'RECHAZADO' | null>(null);
  const [name, setName] = useState('');
  const [comment, setComment] = useState('');
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = q.status === 'ENVIADO' || q.status === 'PENDIENTE_APROBACION';

  const submit = async () => {
    if (!mode) return;
    setBusy(true);
    setError(null);
    try {
      await actions.decide(q.id, { decision: mode, name, comment: comment || null, accept });
      setMode(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2">
        <div className="flex items-center gap-2">
          <FileText className="size-4 text-slate-400" />
          <span className="font-semibold">{q.number}</span>
          <Badge tone={QUOTE_STATUS_TONE[q.status]}>{QUOTE_STATUS[q.status]}</Badge>
        </div>
        <span className="text-xs text-slate-500">
          Emitido el {fmtDate(q.issueDate)} · válido hasta el {fmtDate(q.validUntil)}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="text-xs text-slate-500">
              <th className="px-3 py-1.5 text-left font-medium">Concepto</th>
              <th className="px-3 py-1.5 text-right font-medium">Cant.</th>
              <th className="px-3 py-1.5 text-right font-medium">Precio</th>
              <th className="px-3 py-1.5 text-right font-medium">Importe</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {q.lines.map((l, i) => (
              <tr key={i}>
                <td className="px-3 py-1.5">
                  {l.description}
                  {l.discountPct > 0 && <span className="text-xs text-slate-500"> (dto. {l.discountPct}%)</span>}
                </td>
                <td className="px-3 py-1.5 text-right">{fmtQty(l.quantity)}</td>
                <td className="px-3 py-1.5 text-right">{fmtMoney(l.unitPrice)}</td>
                <td className="px-3 py-1.5 text-right">{fmtMoney(l.lineBase)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-end justify-between gap-3 border-t border-slate-100 px-3 py-2">
        <div className="text-xs text-slate-500">
          Base imponible {fmtMoney(q.taxBase)} · IVA {fmtMoney(q.taxTotal)}
          {q.decidedAt && (
            <p className="mt-1 flex items-center gap-1 text-slate-600">
              <CircleCheck className="size-3.5" /> Decisión registrada el {fmtDateTime(q.decidedAt)}
              {q.decisionName && ` por ${q.decisionName}`}
            </p>
          )}
        </div>
        <p className="text-lg font-semibold">Total {fmtMoney(q.total)}</p>
      </div>
      {q.notes && <p className="border-t border-slate-100 px-3 py-2 text-sm whitespace-pre-line text-slate-600">{q.notes}</p>}
      <div className="flex flex-wrap gap-2 border-t border-slate-100 px-3 py-2">
        <a href={actions.quotePdfUrl(q.id)} target="_blank" rel="noreferrer">
          <Button size="sm" icon={<Download className="size-4" />}>
            Ver PDF
          </Button>
        </a>
        {pending && (
          <>
            <Button size="sm" variant="success" icon={<Check className="size-4" />} onClick={() => setMode('APROBADO')}>
              Aprobar presupuesto
            </Button>
            <Button size="sm" variant="danger" onClick={() => setMode('RECHAZADO')}>
              Rechazar
            </Button>
          </>
        )}
      </div>
      <Modal
        open={!!mode}
        onClose={() => setMode(null)}
        title={mode === 'APROBADO' ? `Aprobar presupuesto ${q.number}` : `Rechazar presupuesto ${q.number}`}
        size="sm"
        footer={
          <>
            <Button onClick={() => setMode(null)}>Cancelar</Button>
            <Button variant={mode === 'APROBADO' ? 'success' : 'danger'} loading={busy} disabled={!name.trim() || (mode === 'APROBADO' && !accept)} onClick={submit}>
              {mode === 'APROBADO' ? 'Confirmar aprobación' : 'Confirmar rechazo'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error && <Alert tone="red">{error}</Alert>}
          <p className="text-sm text-slate-600">
            Importe total: <b>{fmtMoney(q.total)}</b> (IVA incluido). Su decisión quedará registrada con fecha, hora y dirección IP.
          </p>
          <Input label="Nombre y apellidos de quien decide" required value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <Textarea label={mode === 'RECHAZADO' ? 'Motivo (opcional)' : 'Comentario (opcional)'} value={comment} onChange={(e) => setComment(e.target.value)} />
          {mode === 'APROBADO' && <Checkbox label="He revisado el presupuesto y acepto sus condiciones." checked={accept} onChange={(e) => setAccept(e.target.checked)} />}
          {mode === 'RECHAZADO' && <p className="text-xs text-slate-500">Si rechaza el presupuesto, el equipo quedará disponible para su recogida en el estado en que se entregó.</p>}
        </div>
      </Modal>
    </div>
  );
}

function Messages({ ticket: t, send }: { ticket: PublicTicket; send: (b: string) => Promise<unknown> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  return (
    <Card title={<span className="inline-flex items-center gap-1.5"><MessageSquare className="size-4" /> Mensajes con el servicio técnico</span>}>
      {t.messages.length > 0 ? (
        <ul className="mb-4 space-y-2">
          {t.messages.map((m) => (
            <li key={m.id} className={clsx('flex', m.fromClient ? 'justify-end' : 'justify-start')}>
              <div className={clsx('max-w-[85%] rounded-lg px-3 py-2 text-sm', m.fromClient ? 'bg-action-600 text-white' : 'bg-slate-100 text-slate-800')}>
                <p className="whitespace-pre-line">{m.body}</p>
                <p className={clsx('mt-1 text-[11px]', m.fromClient ? 'text-action-100' : 'text-slate-500')}>
                  {m.fromClient ? 'Usted' : m.author} · {fmtDateTime(m.at)}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mb-3 text-sm text-slate-500">Todavía no hay mensajes. Puede escribirnos si tiene cualquier duda.</p>
      )}
      {error && (
        <Alert tone="red" className="mb-2">
          {error}
        </Alert>
      )}
      {sent && (
        <Alert tone="green" className="mb-2">
          Mensaje enviado. Le responderemos lo antes posible.
        </Alert>
      )}
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!text.trim()) return;
          setBusy(true);
          setError(null);
          setSent(false);
          try {
            await send(text.trim());
            setText('');
            setSent(true);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Error');
          } finally {
            setBusy(false);
          }
        }}
      >
        <Textarea wrapperClassName="flex-1" className="flex-1" rows={2} placeholder="Escriba su mensaje…" value={text} onChange={(e) => setText(e.target.value)} maxLength={3000} />
        <Button type="submit" variant="primary" loading={busy} disabled={!text.trim()} className="sm:self-end">
          Enviar
        </Button>
      </form>
    </Card>
  );
}
