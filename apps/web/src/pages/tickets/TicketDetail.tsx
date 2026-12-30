import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, Clock, FileText, Pencil, Printer, Receipt, ShieldCheck, Tag, Truck, UserCog } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { AttachmentGallery } from '@/components/Attachments';
import { Alert, Badge, Button, Card, Checkbox, DataTable, DefinitionList, EmptyState, ErrorState, Loading, PageHeader, Tabs, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth, useUser } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMinutes, fmtMoney } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import {
  ACTIVITY,
  INCIDENT,
  INVOICE_STATUS,
  INVOICE_STATUS_TONE,
  INVOICE_TYPE,
  OUTCOME,
  PAYMENT_STATUS,
  PAYMENT_STATUS_TONE,
  PRIORITY,
  PRIORITY_TONE,
  QUOTE_STATUS,
  QUOTE_STATUS_TONE,
  TICKET_STATUS,
  TICKET_STATUS_TONE,
} from '@/lib/labels';
import { AccessCodePanel, AssignModal, DeliverModal, EditTicketModal, QcModal, StatusModal } from './TicketActions';
import { TicketWork, useCanWork } from './TicketWork';
import type { TicketDetail, Transition } from './types';

type Tab = 'resumen' | 'trabajo' | 'economico' | 'archivos' | 'mensajes' | 'historial';

export function TicketDetailPage() {
  const { id = '' } = useParams();
  const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') as Tab) ?? 'resumen';
  const setTab = (t: Tab) => {
    const n = new URLSearchParams(sp);
    n.set('tab', t);
    n.delete('creado');
    setSp(n, { replace: true });
  };
  const q = useQuery({ queryKey: ['ticket', id], queryFn: () => api.get<TicketDetail>(`/tickets/${id}`) });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} retry={q.refetch} />;
  return <TicketView t={q.data!} tab={tab} setTab={setTab} justCreated={sp.get('creado') === '1'} refetch={q.refetch} />;
}

function TicketView({ t, tab, setTab, justCreated, refetch }: { t: TicketDetail; tab: Tab; setTab: (t: Tab) => void; justCreated: boolean; refetch: () => void }) {
  const { can } = useAuth();
  const user = useUser();
  const canWork = useCanWork(t);
  const [transition, setTransition] = useState<Transition | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [qc, setQc] = useState(false);
  const [delivering, setDelivering] = useState(false);
  const [editing, setEditing] = useState(false);

  const accept = useAction(() => api.post(`/tickets/${t.id}/accept`), { success: 'Trabajo aceptado', invalidate: [['ticket', t.id], ['tickets'], ['workshop']] });
  const isMineUnaccepted = can('tech.work') && !t.acceptedAt && (!t.assignedTech || t.assignedTech.id === user.id) && !['ENTREGADO', 'CANCELADO'].includes(t.status);
  const closed = ['ENTREGADO', 'CANCELADO'].includes(t.status);

  const onTransition = (tr: Transition) => {
    if (tr.via === 'delivery') return setDelivering(true);
    if (tr.via === 'qc' && t.requireQualityControl) return setQc(true);
    setTransition(tr);
  };
  const plainTransitions = t.allowedTransitions.filter((tr) => !(tr.via === 'delivery') && !(tr.via === 'qc' && t.requireQualityControl));
  const canDeliver = can('tickets.deliver') && t.allowedTransitions.some((tr) => tr.via === 'delivery');
  const canQc = can('tickets.qc') && t.status === 'REPARADO' && t.requireQualityControl;

  return (
    <>
      <PageHeader
        back={
          <Link to="/tickets" className="mb-1 inline-block text-xs link">
            ← Reparaciones
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t.number}
            <Badge tone={TICKET_STATUS_TONE[t.status]} className="text-sm">
              {TICKET_STATUS[t.status]}
            </Badge>
            <Badge tone={PRIORITY_TONE[t.priority]}>Prioridad {PRIORITY[t.priority].toLowerCase()}</Badge>
            {t.isWarranty && <Badge tone="teal">Garantía</Badge>}
            {t.overdue && (
              <Badge tone="red">
                <Clock className="size-3" /> Retrasado
              </Badge>
            )}
          </span>
        }
        subtitle={`${t.client.name} · ${t.device.category.name} ${t.device.brand} ${t.device.model} · entrada ${fmtDateTime(t.receivedAt)}`}
        actions={
          <>
            <DocsMenu ticket={t} />
            {(can('tickets.update') || canWork) && !closed && (
              <Button icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
                Editar
              </Button>
            )}
            {can('tickets.assign') && !closed && (
              <Button icon={<UserCog className="size-4" />} onClick={() => setAssigning(true)}>
                {t.assignedTech ? 'Reasignar' : 'Asignar'}
              </Button>
            )}
          </>
        }
      />

      {justCreated && (
        <Alert tone="green" className="mb-4" title={`Reparación ${t.number} registrada`}>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span>Código de consulta para el cliente: <b className="font-mono tracking-wider">{t.trackingCode}</b></span>
            <a href={`/api/tickets/${t.id}/receipt.pdf`} target="_blank" rel="noreferrer">
              <Button size="sm" variant="primary" icon={<Printer className="size-4" />}>
                Imprimir resguardo
              </Button>
            </a>
            <a href={`/api/tickets/${t.id}/label.pdf`} target="_blank" rel="noreferrer">
              <Button size="sm" icon={<Tag className="size-4" />}>
                Imprimir etiqueta
              </Button>
            </a>
            <Button size="sm" onClick={() => setTab('archivos')}>
              Añadir fotos de recepción
            </Button>
          </div>
        </Alert>
      )}

      {/* Barra de acciones del flujo de trabajo */}
      {(isMineUnaccepted || plainTransitions.length > 0 || canDeliver || canQc) && (
        <div className="card mb-4 flex flex-wrap items-center gap-2 p-3">
          <span className="mr-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">Acciones</span>
          {isMineUnaccepted && (
            <Button variant="primary" icon={<Check className="size-4" />} loading={accept.isPending} onClick={() => accept.mutate()}>
              Aceptar trabajo{['RECIBIDO', 'PENDIENTE_DIAGNOSTICO'].includes(t.status) && ' e iniciar diagnóstico'}
            </Button>
          )}
          {canQc && (
            <Button variant="primary" icon={<ShieldCheck className="size-4" />} onClick={() => setQc(true)}>
              Control de calidad
            </Button>
          )}
          {canDeliver && (
            <Button variant="success" icon={<Truck className="size-4" />} onClick={() => setDelivering(true)}>
              Entregar equipo
            </Button>
          )}
          {plainTransitions.map((tr) => (
            <Button
              key={tr.to}
              variant={tr.to === 'CANCELADO' || tr.to === 'NO_REPARABLE' ? 'ghost' : 'secondary'}
              className={clsx((tr.to === 'CANCELADO' || tr.to === 'NO_REPARABLE') && 'text-red-600')}
              onClick={() => onTransition(tr)}
            >
              <span aria-hidden="true">→</span> {tr.label}
            </Button>
          ))}
        </div>
      )}

      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'resumen', label: 'Resumen' },
          { value: 'trabajo', label: 'Trabajo técnico', count: t.tests.length + t.materials.length },
          { value: 'economico', label: 'Presupuestos y facturas', count: t.quotes.length + t.invoices.length, hidden: !can('quotes.view') && !can('invoices.view') },
          { value: 'archivos', label: 'Fotos y documentos', count: t.attachments.length },
          { value: 'mensajes', label: 'Mensajes con el cliente', count: t.unreadClientMessages },
          { value: 'historial', label: 'Historial' },
        ]}
      />

      {tab === 'resumen' && <Summary t={t} />}
      {tab === 'trabajo' && <TicketWork ticket={t} />}
      {tab === 'economico' && <Economic t={t} />}
      {tab === 'archivos' && (
        <Card title="Fotos y documentos">
          <AttachmentGallery
            items={t.attachments}
            uploadPath={`/tickets/${t.id}/attachments`}
            kinds={[
              { value: 'FOTO_RECEPCION', label: 'Foto de recepción (estado de entrada)' },
              { value: 'FOTO_TECNICA', label: 'Foto técnica (durante la reparación)' },
              { value: 'FOTO_SALIDA', label: 'Foto de salida (estado de entrega)' },
              { value: 'DOCUMENTO', label: 'Documento (PDF o imagen)' },
            ]}
            onChanged={refetch}
            canUpload={can('tickets.update') || canWork}
            canManage={can('tickets.update') || canWork}
          />
        </Card>
      )}
      {tab === 'mensajes' && <Messages t={t} />}
      {tab === 'historial' && <History t={t} />}

      <StatusModal ticket={t} transition={transition} onClose={() => setTransition(null)} />
      {assigning && <AssignModal ticket={t} open onClose={() => setAssigning(false)} />}
      <QcModal ticket={t} open={qc} onClose={() => setQc(false)} />
      {delivering && <DeliverModal ticket={t} open onClose={() => setDelivering(false)} />}
      {editing && <EditTicketModal ticket={t} open onClose={() => setEditing(false)} />}
    </>
  );
}

function DocsMenu({ ticket: t }: { ticket: TicketDetail }) {
  const [open, setOpen] = useState(false);
  const docs = [
    { href: `/api/tickets/${t.id}/receipt.pdf`, label: 'Resguardo de depósito' },
    { href: `/api/tickets/${t.id}/label.pdf`, label: 'Etiqueta con QR' },
    { href: `/api/tickets/${t.id}/report.pdf`, label: 'Informe técnico' },
    ...(t.status === 'ENTREGADO' ? [{ href: `/api/tickets/${t.id}/delivery.pdf`, label: 'Justificante de entrega' }] : []),
  ];
  return (
    <div className="relative">
      <Button icon={<Printer className="size-4" />} onClick={() => setOpen((o) => !o)} onBlur={() => setTimeout(() => setOpen(false), 150)}>
        Documentos
      </Button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-56 rounded-md border border-slate-200 bg-white py-1 shadow-lg">
          {docs.map((d) => (
            <a key={d.href} href={d.href} target="_blank" rel="noreferrer" className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50">
              <FileText className="size-4 text-slate-400" /> {d.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function Summary({ t }: { t: TicketDetail }) {
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card title="Incidencia">
          <DefinitionList
            items={[
              ['Tipo', INCIDENT[t.incidentType]],
              ['Resultado', t.outcome ? OUTCOME[t.outcome] : null],
              ['Fecha estimada', <span key="e" className={clsx(t.overdue && 'font-semibold text-red-600')}>{fmtDate(t.estimatedDate)}</span>],
              ['Importe autorizado sin presupuesto', t.authorizedAmount ? fmtMoney(t.authorizedAmount) : 'Ninguno'],
              ['Accesorios entregados', t.accessoriesReceived],
              ['Estado de conservación', t.conservationState],
              ['Copia de seguridad de datos', t.dataBackupRequested ? 'Solicitada' : 'No solicitada'],
              ['Garantía', t.warrantyClaim ? <Link key="w" className="link" to={`/tickets/${t.warrantyClaim.ticket.id}`}>Reclamación sobre {t.warrantyClaim.ticket.number}</Link> : null],
            ]}
          />
          <div className="mt-4 grid gap-4 border-t border-slate-100 pt-3 md:grid-cols-2">
            <div>
              <p className="text-xs text-slate-500">Avería declarada por el cliente</p>
              <p className="whitespace-pre-line">{t.problemDescription}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Diagnóstico inicial</p>
              <p className="whitespace-pre-line">{t.initialDiagnosis ?? '—'}</p>
              {t.technicalReport?.diagnosis && (
                <>
                  <p className="mt-2 text-xs text-slate-500">Diagnóstico técnico</p>
                  <p className="whitespace-pre-line">{t.technicalReport.diagnosis}</p>
                </>
              )}
            </div>
          </div>
        </Card>
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Notas internas">
            <p className="text-sm whitespace-pre-line">{t.internalNotes ?? <span className="text-slate-400">Sin notas</span>}</p>
          </Card>
          <Card title="Observaciones para el cliente">
            <p className="text-sm whitespace-pre-line">{t.publicNotes ?? <span className="text-slate-400">Sin observaciones</span>}</p>
          </Card>
        </div>
        {t.deliveredAt && (
          <Card title="Entrega">
            <DefinitionList
              items={[
                ['Fecha', fmtDateTime(t.deliveredAt)],
                ['Entregado por', t.deliveredBy?.name],
                ['Recogido por', `${t.deliveredToName ?? ''}${t.deliveredToDocument ? ` (${t.deliveredToDocument})` : ''}`],
                ['Observaciones', t.deliveryNotes],
              ]}
            />
          </Card>
        )}
      </div>
      <div className="space-y-4">
        <Card title="Cliente">
          <Link to={`/clientes/${t.client.id}`} className="font-medium link">
            {t.client.name}
          </Link>
          <p className="text-xs text-slate-500">{t.client.code}{t.client.taxId && ` · ${t.client.taxId}`}</p>
          {t.client.phone && (
            <p className="mt-2">
              <a className="link" href={`tel:${t.client.phone}`}>{t.client.phone}</a>
            </p>
          )}
          {t.client.email && <p className="truncate text-sm">{t.client.email}</p>}
          <p className="mt-2 text-xs text-slate-500">
            Código de consulta: <span className="font-mono font-semibold tracking-wider text-slate-700">{t.trackingCode}</span>
          </p>
        </Card>
        <Card title="Equipo">
          <Link to={`/equipos/${t.device.id}`} className="font-medium link">
            {t.device.brand} {t.device.model}
          </Link>
          <p className="text-sm text-slate-600">{t.device.category.name}</p>
          <p className="text-sm text-slate-600">{t.device.serialNumber ? `S/N ${t.device.serialNumber}` : 'Sin nº de serie'}</p>
          {t.device.inventoryNumber && <p className="text-sm text-slate-600">Inventario: {t.device.inventoryNumber}</p>}
          <div className="mt-3">
            <AccessCodePanel ticket={t} />
          </div>
        </Card>
        <Card title="Responsables y tiempos">
          <DefinitionList
            cols={1}
            items={[
              [
                'Técnico asignado',
                t.assignedTech ? (
                  <span key="t">
                    {t.assignedTech.name} {t.acceptedAt ? <span className="text-xs text-emerald-600">(aceptado {fmtDate(t.acceptedAt)})</span> : <span className="text-xs text-orange-600">(pendiente de aceptar)</span>}
                  </span>
                ) : (
                  'Sin asignar'
                ),
              ],
              ['Recepcionado por', t.createdBy?.name],
              ['Sucursal / departamento', [t.branch?.name, t.department?.name].filter(Boolean).join(' · ')],
              ['Tiempo invertido', fmtMinutes(t.totals.minutes)],
              ['Control de calidad', t.qcAt ? `${t.qcBy?.name ?? ''} · ${fmtDateTime(t.qcAt)}` : null],
            ]}
          />
        </Card>
        {t.warranty && (
          <Card title="Garantía de esta reparación">
            <p className="flex items-center gap-1.5 text-sm">
              <ShieldCheck className="size-4 text-emerald-600" /> Hasta el {fmtDate(t.warranty.endDate)} {t.warranty.status !== 'ACTIVA' && <Badge tone="red">Anulada</Badge>}
            </p>
            {t.warranty.terms && <p className="mt-1 text-xs text-slate-500">{t.warranty.terms}</p>}
          </Card>
        )}
      </div>
    </div>
  );
}

function Economic({ t }: { t: TicketDetail }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const createQuote = useAction(() => api.post<{ id: string }>('/quotes', { clientId: t.client.id, ticketId: t.id, fromTicket: true, lines: [] }), {
    success: 'Presupuesto creado a partir del trabajo registrado',
    invalidate: [['ticket', t.id], ['quotes']],
    onSuccess: (q) => navigate(`/presupuestos/${q.id}`),
  });
  const approved = t.quotes.find((q) => q.status === 'APROBADO');
  const createInvoice = useAction(
    () =>
      api.post<{ id: string }>('/invoices', approved ? { clientId: t.client.id, ticketId: t.id, quoteId: approved.id } : { clientId: t.client.id, ticketId: t.id, fromTicket: true }),
    { success: 'Borrador de factura creado', invalidate: [['ticket', t.id], ['invoices']], onSuccess: (i) => navigate(`/facturas/${i.id}`) },
  );
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {can('quotes.view') && (
        <Card
          title="Presupuestos"
          bodyClassName="p-0"
          actions={
            can('quotes.create') &&
            !['ENTREGADO', 'CANCELADO'].includes(t.status) && (
              <Button size="sm" variant="primary" icon={<FileText className="size-4" />} loading={createQuote.isPending} onClick={() => createQuote.mutate()}>
                Crear presupuesto
              </Button>
            )
          }
        >
          <DataTable
            rows={t.quotes}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/presupuestos/${r.id}`)}
            empty={<EmptyState title="Sin presupuestos" description="Al crear el presupuesto se incluyen la mano de obra registrada y los materiales utilizados; puede ajustarlo antes de enviarlo." />}
            columns={[
              { header: 'Nº', cell: (r) => <span className="font-medium">{r.number}</span> },
              { header: 'Fecha', cell: (r) => fmtDate(r.issueDate) },
              { header: 'Total', align: 'right', cell: (r) => fmtMoney(r.total) },
              { header: 'Estado', cell: (r) => <Badge tone={QUOTE_STATUS_TONE[r.status]}>{QUOTE_STATUS[r.status]}</Badge> },
            ]}
          />
        </Card>
      )}
      {can('invoices.view') && (
        <Card
          title="Facturas"
          bodyClassName="p-0"
          actions={
            can('invoices.create') && (
              <Button size="sm" variant="primary" icon={<Receipt className="size-4" />} loading={createInvoice.isPending} onClick={() => createInvoice.mutate()}>
                {approved ? `Facturar presupuesto ${approved.number}` : 'Crear factura'}
              </Button>
            )
          }
        >
          <DataTable
            rows={t.invoices}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/facturas/${r.id}`)}
            empty={<EmptyState title="Sin facturas" />}
            columns={[
              { header: 'Nº', cell: (r) => <span className="font-medium">{r.number ?? 'Borrador'}</span> },
              { header: 'Tipo', cell: (r) => INVOICE_TYPE[r.type] },
              { header: 'Total', align: 'right', cell: (r) => fmtMoney(r.total) },
              { header: 'Estado', cell: (r) => <Badge tone={INVOICE_STATUS_TONE[r.status]}>{INVOICE_STATUS[r.status]}</Badge> },
              { header: 'Cobro', cell: (r) => (r.status !== 'EMITIDA' ? '—' : r.total < 0 ? <Badge tone="violet">Abono</Badge> : <Badge tone={PAYMENT_STATUS_TONE[r.paymentStatus]}>{PAYMENT_STATUS[r.paymentStatus]}</Badge>) },
            ]}
          />
        </Card>
      )}
    </div>
  );
}

function Messages({ t }: { t: TicketDetail }) {
  const { can } = useAuth();
  const canWork = useCanWork(t);
  const [body, setBody] = useState('');
  const [notify, setNotify] = useState(true);
  const send = useAction(() => api.post(`/tickets/${t.id}/messages`, { body, notify }), {
    success: notify ? 'Mensaje enviado y notificado al cliente' : 'Mensaje registrado',
    invalidate: [['ticket', t.id], ['communications']],
    onSuccess: () => setBody(''),
  });
  const markRead = useAction(() => api.post(`/tickets/${t.id}/messages/read`), { invalidate: [['ticket', t.id]] });
  const canSend = (can('tickets.update') || canWork) && !t.client.anonymizedAt;
  return (
    <Card
      title="Conversación con el cliente"
      actions={
        t.unreadClientMessages > 0 && (
          <Button size="sm" onClick={() => markRead.mutate()}>
            Marcar como leídos
          </Button>
        )
      }
    >
      <p className="mb-3 text-xs text-slate-500">El cliente ve estos mensajes en su portal o en la consulta pública, y puede responder desde allí.</p>
      {t.messages.length ? (
        <ul className="mb-4 space-y-2">
          {t.messages.map((m) => (
            <li key={m.id} className={clsx('flex', m.fromClient ? 'justify-start' : 'justify-end')}>
              <div className={clsx('max-w-[80%] rounded-lg px-3 py-2 text-sm', m.fromClient ? 'bg-slate-100' : 'bg-action-600 text-white')}>
                <p className="whitespace-pre-line">{m.body}</p>
                <p className={clsx('mt-1 text-[11px]', m.fromClient ? 'text-slate-500' : 'text-action-100')}>
                  {m.fromClient ? 'Cliente' : m.author?.name} · {fmtDateTime(m.createdAt)}
                  {m.fromClient && !m.readAt && <b className="ml-1 text-orange-600">· nuevo</b>}
                </p>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState title="Sin mensajes" />
      )}
      {canSend && (
        <div className="space-y-2 border-t border-slate-100 pt-3">
          <Textarea rows={3} placeholder="Escriba un mensaje para el cliente…" value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Checkbox label="Avisar al cliente por su canal preferido (correo / WhatsApp)" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            <Button variant="primary" disabled={!body.trim()} loading={send.isPending} onClick={() => send.mutate()}>
              Enviar
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function History({ t }: { t: TicketDetail }) {
  const { can } = useAuth();
  const canWork = useCanWork(t);
  const [note, setNote] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const add = useAction(() => api.post(`/tickets/${t.id}/notes`, { content: note, isPublic }), {
    success: 'Nota añadida',
    invalidate: [['ticket', t.id]],
    onSuccess: () => setNote(''),
  });
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Card title="Historial de estados">
        <ol className="relative space-y-4 border-l border-slate-200 pl-4">
          {[...t.statusHistory].reverse().map((h) => (
            <li key={h.id} className="relative">
              <span className="absolute top-1 -left-[21px] size-2.5 rounded-full bg-action-500 ring-4 ring-white" />
              <Badge tone={TICKET_STATUS_TONE[h.toStatus]}>{TICKET_STATUS[h.toStatus]}</Badge>
              <p className="mt-1 text-xs text-slate-500">
                {fmtDateTime(h.createdAt)} · {h.user?.name ?? 'Cliente / sistema'}
              </p>
              {h.comment && <p className="mt-0.5 text-sm text-slate-700">{h.comment}</p>}
            </li>
          ))}
        </ol>
      </Card>
      <Card title="Actividad" className="lg:col-span-2">
        {(can('tickets.update') || canWork) && (
          <div className="mb-4 space-y-2 rounded-md bg-slate-50 p-3">
            <Textarea rows={2} placeholder="Añadir una nota al historial…" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex items-center justify-between">
              <Checkbox label="Visible para el cliente" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />
              <Button size="sm" variant="primary" disabled={!note.trim()} loading={add.isPending} onClick={() => add.mutate()}>
                Añadir nota
              </Button>
            </div>
          </div>
        )}
        <ul className="divide-y divide-slate-100">
          {t.activities.map((a) => (
            <li key={a.id} className="flex gap-3 py-2.5">
              <div className="w-32 shrink-0 text-xs text-slate-500">{fmtDateTime(a.createdAt)}</div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge>{ACTIVITY[a.type] ?? a.type}</Badge>
                  {a.isPublic && <Badge tone="blue">Visible cliente</Badge>}
                  <span className="text-xs text-slate-500">{a.user?.name ?? 'Sistema'}</span>
                </div>
                <p className="mt-1 text-sm whitespace-pre-line text-slate-700">{a.content}</p>
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
