import { useQuery } from '@tanstack/react-query';
import { CircleCheck, CircleX, Play, Plus, Square, Trash } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useConfirm } from '@/components/feedback';
import { Badge, Button, Card, Checkbox, DataTable, EmptyState, Input, Modal, Select, Textarea } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { useAuth, useUser } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMinutes, fmtMoney } from '@/lib/format';
import { clean, useAction, useForm } from '@/lib/hooks';
import { PART_REQUEST_STATUS, PART_REQUEST_TONE } from '@/lib/labels';
import type { TicketDetail } from './types';

const inv = (id: string) => [['ticket', id], ['timer'], ['workshop']];

/** ¿Puede el usuario registrar trabajo técnico en este ticket? (la API lo vuelve a comprobar) */
export function useCanWork(t: TicketDetail) {
  const { can } = useAuth();
  const user = useUser();
  if (!can('tech.work')) return false;
  if (['ENTREGADO', 'CANCELADO'].includes(t.status)) return false;
  if (user.role === 'TECNICO') return !t.assignedTech || t.assignedTech.id === user.id;
  return true;
}

export function TicketWork({ ticket: t }: { ticket: TicketDetail }) {
  const canWork = useCanWork(t);
  return (
    <div className="space-y-4">
      <ReportForm ticket={t} canWork={canWork} />
      <div className="grid gap-4 xl:grid-cols-2">
        <Tests ticket={t} canWork={canWork} />
        <TimeTracking ticket={t} canWork={canWork} />
      </div>
      <Materials ticket={t} canWork={canWork} />
      <PartRequests ticket={t} canWork={canWork} />
    </div>
  );
}

const REPORT_FIELDS: [keyof NonNullable<TicketDetail['technicalReport']>, string, string][] = [
  ['detectedProblem', 'Problema detectado', 'Síntomas comprobados por el técnico'],
  ['cause', 'Causa', 'Origen de la avería'],
  ['diagnosis', 'Diagnóstico', 'Visible para el cliente'],
  ['solution', 'Solución aplicada', 'Visible para el cliente'],
  ['replacedComponents', 'Componentes sustituidos', ''],
  ['testsSummary', 'Pruebas realizadas', 'Resumen de verificaciones'],
  ['finalResult', 'Resultado final', ''],
  ['recommendations', 'Recomendaciones', 'Consejos de uso o mantenimiento para el cliente'],
];

function ReportForm({ ticket: t, canWork }: { ticket: TicketDetail; canWork: boolean }) {
  const initial = Object.fromEntries(REPORT_FIELDS.map(([k]) => [k, (t.technicalReport?.[k] as string | null) ?? ''])) as Record<string, string>;
  const [values, setValues] = useState(initial);
  const dirty = REPORT_FIELDS.some(([k]) => (values[k] ?? '') !== (initial[k] ?? ''));
  useEffect(() => setValues(initial), [t.technicalReport?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useAction(() => api.put(`/tickets/${t.id}/report`, clean(values)), { success: 'Ficha técnica guardada', invalidate: inv(t.id) });
  return (
    <Card
      title="Ficha técnica"
      actions={
        <>
          {t.technicalReport?.updatedBy && (
            <span className="text-xs text-slate-500">
              Actualizada por {t.technicalReport.updatedBy.name} · {fmtDateTime(t.technicalReport.updatedAt)}
            </span>
          )}
          <a href={`/api/tickets/${t.id}/report.pdf`} target="_blank" rel="noreferrer">
            <Button size="sm">Informe PDF</Button>
          </a>
          {canWork && (
            <Button size="sm" variant="primary" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
              Guardar ficha
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-3 md:grid-cols-2">
        {REPORT_FIELDS.map(([k, label, hint]) => (
          <Textarea key={k} label={label} hint={hint} rows={3} value={values[k] ?? ''} onChange={(e) => setValues({ ...values, [k]: e.target.value })} disabled={!canWork} />
        ))}
      </div>
    </Card>
  );
}

function Tests({ ticket: t, canWork }: { ticket: TicketDetail; canWork: boolean }) {
  const [desc, setDesc] = useState('');
  const [notes, setNotes] = useState('');
  const confirm = useConfirm();
  const add = useAction((passed: boolean) => api.post(`/tickets/${t.id}/tests`, { description: desc, passed, notes: notes || null }), {
    success: 'Prueba registrada',
    invalidate: inv(t.id),
    onSuccess: () => {
      setDesc('');
      setNotes('');
    },
  });
  const del = useAction((id: string) => api.del(`/tickets/${t.id}/tests/${id}`), { invalidate: inv(t.id) });
  return (
    <Card title="Pruebas de funcionamiento">
      {canWork && (
        <div className="mb-3 space-y-2 rounded-md bg-slate-50 p-3">
          <Input placeholder="Prueba realizada (p. ej. test de memoria, arranque, carga…)" value={desc} onChange={(e) => setDesc(e.target.value)} />
          <Input placeholder="Observaciones (opcional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="flex gap-2">
            <Button size="sm" variant="success" icon={<CircleCheck className="size-4" />} disabled={!desc.trim()} loading={add.isPending && add.variables === true} onClick={() => add.mutate(true)}>
              Correcta
            </Button>
            <Button size="sm" variant="danger" icon={<CircleX className="size-4" />} disabled={!desc.trim()} loading={add.isPending && add.variables === false} onClick={() => add.mutate(false)}>
              Fallida
            </Button>
          </div>
        </div>
      )}
      {t.tests.length ? (
        <ul className="divide-y divide-slate-100">
          {t.tests.map((x) => (
            <li key={x.id} className="flex items-start gap-2 py-2">
              {x.passed ? <CircleCheck className="mt-0.5 size-4 text-emerald-600" /> : <CircleX className="mt-0.5 size-4 text-red-600" />}
              <div className="flex-1">
                <p className="text-sm font-medium">{x.description}</p>
                {x.notes && <p className="text-xs text-slate-600">{x.notes}</p>}
                <p className="text-xs text-slate-400">
                  {x.user?.name} · {fmtDateTime(x.createdAt)}
                </p>
              </div>
              {canWork && (
                <button
                  className="text-slate-300 hover:text-red-600"
                  aria-label="Eliminar prueba"
                  onClick={async () => (await confirm({ title: 'Eliminar prueba', message: x.description, danger: true })).confirmed && del.mutate(x.id)}
                >
                  <Trash className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">Sin pruebas registradas.</p>
      )}
    </Card>
  );
}

function TimeTracking({ ticket: t, canWork }: { ticket: TicketDetail; canWork: boolean }) {
  const user = useUser();
  const confirm = useConfirm();
  const running = t.timeEntries.find((e) => !e.endedAt && e.user.id === user.id);
  const [stopDesc, setStopDesc] = useState('');
  const [manual, setManual] = useState(false);
  const mf = useForm({ hours: '0', minutes: '30', description: '', billable: true, date: '' });
  const start = useAction(() => api.post(`/tickets/${t.id}/time/start`), { success: 'Cronómetro iniciado', invalidate: inv(t.id) });
  const stop = useAction(() => api.post(`/tickets/${t.id}/time/stop`, { description: stopDesc || null, billable: true }), {
    success: 'Tiempo registrado',
    invalidate: inv(t.id),
    onSuccess: () => setStopDesc(''),
  });
  const addManual = useAction(
    () =>
      api.post(`/tickets/${t.id}/time`, {
        minutes: Number(mf.values.hours) * 60 + Number(mf.values.minutes),
        description: mf.values.description || null,
        billable: mf.values.billable,
        startedAt: mf.values.date || undefined,
      }),
    { success: 'Tiempo añadido', invalidate: inv(t.id), onSuccess: () => setManual(false) },
  );
  const del = useAction((id: string) => api.del(`/tickets/${t.id}/time/${id}`), { invalidate: inv(t.id) });
  const billable = t.timeEntries.filter((e) => e.billable && e.endedAt).reduce((s, e) => s + e.minutes, 0);

  return (
    <Card
      title="Control de tiempos"
      actions={
        <span className="text-xs text-slate-500">
          Total {fmtMinutes(t.totals.minutes)} · facturable {fmtMinutes(billable)}
        </span>
      }
    >
      {canWork && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md bg-slate-50 p-3">
          {running ? (
            <>
              <Badge tone="green">En marcha desde {fmtDateTime(running.startedAt)}</Badge>
              <Input className="min-w-48 flex-1" placeholder="Trabajo realizado" value={stopDesc} onChange={(e) => setStopDesc(e.target.value)} />
              <Button size="sm" variant="danger" icon={<Square className="size-3.5" />} loading={stop.isPending} onClick={() => stop.mutate()}>
                Detener
              </Button>
            </>
          ) : (
            <Button size="sm" variant="success" icon={<Play className="size-3.5" />} loading={start.isPending} onClick={() => start.mutate()}>
              Iniciar cronómetro
            </Button>
          )}
          <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => setManual(true)}>
            Añadir tiempo manual
          </Button>
        </div>
      )}
      {t.timeEntries.length ? (
        <ul className="divide-y divide-slate-100">
          {t.timeEntries.map((e) => (
            <li key={e.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="w-20 font-medium">{e.endedAt ? fmtMinutes(e.minutes) : <Badge tone="green">En curso</Badge>}</span>
              <div className="flex-1">
                <p>{e.description ?? <span className="text-slate-400">Sin descripción</span>}</p>
                <p className="text-xs text-slate-400">
                  {e.user.name} · {fmtDateTime(e.startedAt)} {!e.billable && '· no facturable'}
                </p>
              </div>
              {canWork && e.endedAt && (e.user.id === user.id || user.role !== 'TECNICO') && (
                <button className="text-slate-300 hover:text-red-600" aria-label="Eliminar tiempo" onClick={async () => (await confirm({ title: 'Eliminar registro de tiempo', danger: true })).confirmed && del.mutate(e.id)}>
                  <Trash className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-slate-500">Sin tiempos registrados.</p>
      )}
      <Modal
        open={manual}
        onClose={() => setManual(false)}
        title="Añadir tiempo"
        size="sm"
        footer={
          <>
            <Button onClick={() => setManual(false)}>Cancelar</Button>
            <Button variant="primary" loading={addManual.isPending} disabled={Number(mf.values.hours) * 60 + Number(mf.values.minutes) < 1} onClick={() => addManual.mutate()}>
              Añadir
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Input label="Horas" type="number" min={0} max={24} {...mf.bind('hours')} />
          <Input label="Minutos" type="number" min={0} max={59} {...mf.bind('minutes')} />
          <Input wrapperClassName="col-span-2" label="Fecha y hora de inicio (opcional)" type="datetime-local" {...mf.bind('date')} />
          <Input wrapperClassName="col-span-2" label="Trabajo realizado" {...mf.bind('description')} />
          <Checkbox className="col-span-2" label="Tiempo facturable" checked={mf.values.billable} onChange={(e) => mf.set('billable', e.target.checked)} />
        </div>
      </Modal>
    </Card>
  );
}

interface ProductOption {
  id: string;
  code: string;
  name: string;
  stock: number;
  salePrice: number;
  serialTracked: boolean;
}

function Materials({ ticket: t, canWork }: { ticket: TicketDetail; canWork: boolean }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const del = useAction((id: string) => api.del(`/tickets/${t.id}/materials/${id}`), { success: 'Material retirado y stock repuesto', invalidate: [...inv(t.id), ['products']] });
  const showCost = can('inventory.manage') || can('dashboard.financial');
  return (
    <Card
      title="Materiales y repuestos utilizados"
      bodyClassName="p-0"
      actions={
        canWork && (
          <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            Añadir material
          </Button>
        )
      }
    >
      <DataTable
        rows={t.materials}
        rowKey={(r) => r.id}
        empty={<EmptyState title="Sin materiales" description="Los materiales del inventario se descuentan del stock automáticamente." />}
        columns={[
          { header: 'Material', cell: (r) => <span>{r.product && <span className="mr-1 font-mono text-xs text-slate-400">{r.product.code}</span>}{r.description}</span> },
          { header: 'Cant.', align: 'right', cell: (r) => r.quantity },
          ...(showCost ? [{ header: 'Coste', align: 'right' as const, cell: (r: TicketDetail['materials'][number]) => fmtMoney(r.unitCost) }] : []),
          { header: 'PVP', align: 'right', cell: (r) => fmtMoney(r.unitPrice) },
          { header: 'Importe', align: 'right', cell: (r) => fmtMoney(r.unitPrice * r.quantity) },
          { header: 'Añadido', cell: (r) => <span className="text-xs text-slate-500">{r.addedBy?.name} · {fmtDate(r.createdAt)}</span> },
          {
            header: '',
            align: 'right',
            cell: (r) =>
              canWork && (
                <button
                  className="text-slate-300 hover:text-red-600"
                  aria-label="Quitar material"
                  onClick={async () => (await confirm({ title: 'Quitar material', message: `${r.description}. ${r.product ? 'Se devolverá al stock.' : ''}`, danger: true })).confirmed && del.mutate(r.id)}
                >
                  <Trash className="size-4" />
                </button>
              ),
          },
        ]}
        footer={
          t.materials.length > 0 && (
            <tfoot className="bg-slate-50 text-sm font-semibold">
              <tr>
                <td className="td" colSpan={showCost ? 4 : 3}>
                  Total materiales
                </td>
                <td className="td text-right">{fmtMoney(t.totals.materialsPrice)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )
        }
      />
      <AddMaterialModal ticket={t} open={open} onClose={() => setOpen(false)} />
    </Card>
  );
}

function AddMaterialModal({ ticket: t, open, onClose }: { ticket: TicketDetail; open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<'stock' | 'libre'>('stock');
  const [q, setQ] = useState('');
  const [product, setProduct] = useState<ProductOption | null>(null);
  const [serialId, setSerialId] = useState('');
  const f = useForm({ quantity: '1', unitPrice: '', description: '', unitCost: '' });
  const products = useQuery({
    queryKey: ['products', 'picker', q],
    queryFn: () => api.get<Paged<ProductOption>>('/inventory/products', { q, pageSize: 10 }),
    enabled: open && mode === 'stock' && q.length >= 2,
  });
  const serials = useQuery({
    queryKey: ['serials', product?.id],
    queryFn: () => api.get<{ id: string; serialNumber: string }[]>(`/inventory/products/${product!.id}/serials`),
    enabled: !!product?.serialTracked,
  });
  const reset = () => {
    setProduct(null);
    setSerialId('');
    setQ('');
    f.reset();
  };
  const add = useAction(
    () =>
      api.post(
        `/tickets/${t.id}/materials`,
        mode === 'stock'
          ? { productId: product!.id, serialId: serialId || null, quantity: Number(f.values.quantity), unitPrice: f.values.unitPrice === '' ? undefined : Number(f.values.unitPrice) }
          : { description: f.values.description, quantity: Number(f.values.quantity), unitPrice: Number(f.values.unitPrice || 0), unitCost: Number(f.values.unitCost || 0) },
      ),
    {
      success: 'Material añadido',
      invalidate: [...inv(t.id), ['products']],
      onSuccess: () => {
        reset();
        onClose();
      },
    },
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Añadir material"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            loading={add.isPending}
            disabled={mode === 'stock' ? !product || (product.serialTracked && !serialId) : !f.values.description.trim()}
            onClick={() => add.mutate()}
          >
            Añadir
          </Button>
        </>
      }
    >
      <div className="mb-3 inline-flex rounded-md border border-slate-300 p-0.5 text-sm">
        <button className={`rounded px-3 py-1 ${mode === 'stock' ? 'bg-brand-900 text-white' : ''}`} onClick={() => setMode('stock')}>
          Del inventario
        </button>
        <button className={`rounded px-3 py-1 ${mode === 'libre' ? 'bg-brand-900 text-white' : ''}`} onClick={() => setMode('libre')}>
          Fuera de inventario
        </button>
      </div>
      {mode === 'stock' ? (
        <div className="space-y-3">
          {product ? (
            <div className="flex items-center justify-between rounded-md border border-action-200 bg-action-50 px-3 py-2">
              <span>
                <span className="font-mono text-xs text-slate-500">{product.code}</span> {product.name} · stock {product.stock}
              </span>
              <Button size="sm" variant="ghost" onClick={() => setProduct(null)}>
                Cambiar
              </Button>
            </div>
          ) : (
            <>
              <Input placeholder="Buscar producto por nombre, código o referencia…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
              <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
                {products.data?.items.map((p) => (
                  <li key={p.id}>
                    <button className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-action-50 disabled:opacity-50" disabled={p.stock < 1} onClick={() => setProduct(p)}>
                      <span>
                        <span className="font-mono text-xs text-slate-500">{p.code}</span> {p.name}
                      </span>
                      <span className={`text-xs ${p.stock < 1 ? 'text-red-600' : 'text-slate-500'}`}>
                        {p.stock} uds · {fmtMoney(p.salePrice)}
                      </span>
                    </button>
                  </li>
                ))}
                {q.length >= 2 && products.data?.items.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">Sin resultados</li>}
                {q.length < 2 && <li className="px-3 py-2 text-sm text-slate-400">Escriba al menos 2 caracteres</li>}
              </ul>
            </>
          )}
          {product?.serialTracked && (
            <Select label="Número de serie" placeholder="Seleccione…" options={(serials.data ?? []).map((s) => ({ value: s.id, label: s.serialNumber }))} value={serialId} onChange={(e) => setSerialId(e.target.value)} />
          )}
          {product && (
            <div className="grid grid-cols-2 gap-3">
              <Input label="Cantidad" type="number" min={1} max={product.stock} disabled={product.serialTracked} {...f.bind('quantity')} />
              <Input label="PVP unitario (€)" type="number" step="0.01" min={0} placeholder={String(product.salePrice)} {...f.bind('unitPrice')} />
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <Input wrapperClassName="col-span-2" label="Descripción" required {...f.bind('description')} />
          <Input label="Cantidad" type="number" min={1} {...f.bind('quantity')} />
          <Input label="PVP unitario (€)" type="number" step="0.01" min={0} {...f.bind('unitPrice')} />
          <Input label="Coste unitario (€)" type="number" step="0.01" min={0} {...f.bind('unitCost')} />
        </div>
      )}
    </Modal>
  );
}

function PartRequests({ ticket: t, canWork }: { ticket: TicketDetail; canWork: boolean }) {
  const [open, setOpen] = useState(false);
  const f = useForm({ description: '', quantity: '1', notes: '', setPending: true });
  const create = useAction(() => api.post(`/tickets/${t.id}/part-requests`, { ...clean({ description: f.values.description, notes: f.values.notes }), quantity: Number(f.values.quantity), setPending: f.values.setPending }), {
    success: 'Solicitud de repuesto enviada',
    invalidate: [...inv(t.id), ['part-requests']],
    onSuccess: () => {
      f.reset();
      setOpen(false);
    },
  });
  const canSetPending = ['EN_DIAGNOSTICO', 'PRESUPUESTO_APROBADO', 'EN_REPARACION'].includes(t.status);
  return (
    <Card
      title="Solicitudes de repuestos"
      bodyClassName="p-0"
      actions={
        canWork && (
          <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            Solicitar repuesto
          </Button>
        )
      }
    >
      <DataTable
        rows={t.partRequests}
        rowKey={(r) => r.id}
        empty={<EmptyState title="Sin solicitudes de repuestos" />}
        columns={[
          { header: 'Repuesto', cell: (r) => <span>{r.description}{r.product && <span className="ml-1 text-xs text-slate-500">({r.product.code}, stock {r.product.stock})</span>}</span> },
          { header: 'Cant.', align: 'right', cell: (r) => r.quantity },
          { header: 'Proveedor', cell: (r) => r.supplier?.name ?? '—' },
          { header: 'Previsto', cell: (r) => fmtDate(r.expectedAt) },
          { header: 'Estado', cell: (r) => <Badge tone={PART_REQUEST_TONE[r.status]}>{PART_REQUEST_STATUS[r.status]}</Badge> },
          { header: 'Solicitado', cell: (r) => <span className="text-xs text-slate-500">{r.requestedBy?.name} · {fmtDate(r.createdAt)}</span> },
        ]}
      />
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Solicitar repuesto"
        size="sm"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancelar</Button>
            <Button variant="primary" loading={create.isPending} disabled={!f.values.description.trim()} onClick={() => create.mutate()}>
              Enviar solicitud
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input label="Repuesto necesario" required placeholder="Marca, modelo, referencia…" {...f.bind('description')} />
          <Input label="Cantidad" type="number" min={1} {...f.bind('quantity')} />
          <Textarea label="Notas para compras" rows={2} {...f.bind('notes')} />
          {canSetPending && <Checkbox label="Pasar el ticket a «Pendiente de repuestos»" checked={f.values.setPending} onChange={(e) => f.set('setPending', e.target.checked)} />}
          <p className="text-xs text-slate-500">El responsable de compras recibirá un aviso y gestionará el pedido desde Inventario → Solicitudes.</p>
        </div>
      </Modal>
    </Card>
  );
}
