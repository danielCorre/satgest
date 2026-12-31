import { CircleCheck, CircleX, Play, Plus, Square, Trash } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useConfirm } from '@/components/feedback';
import { Badge, Button, Card, DataTable, EmptyState, Input, Modal, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth, useUser } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMinutes, fmtMoney } from '@/lib/format';
import { clean, useAction, useForm, useOpenDocument } from '@/lib/hooks';
import type { TicketDetail } from './types';

const inv = (id: string) => [['ticket', id], ['timer'], ['workshop']];

/** ¿Puede el usuario registrar trabajo técnico en este ticket? (las reglas de Firestore lo vuelven a comprobar) */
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
    </div>
  );
}

const REPORT_FIELDS: [keyof NonNullable<TicketDetail['technicalReport']>, string, string][] = [
  ['detectedProblem', 'Problema detectado', 'Síntomas comprobados por el técnico'],
  ['cause', 'Causa', 'Origen de la avería'],
  ['diagnosis', 'Diagnóstico', 'Aparece en el justificante de entrega'],
  ['solution', 'Solución aplicada', 'Aparece en el justificante de entrega'],
  ['replacedComponents', 'Componentes sustituidos', ''],
  ['testsSummary', 'Pruebas realizadas', 'Resumen de verificaciones'],
  ['finalResult', 'Resultado final', ''],
  ['recommendations', 'Recomendaciones', 'Consejos de uso o mantenimiento para el cliente'],
];

function ReportForm({ ticket: t, canWork }: { ticket: TicketDetail; canWork: boolean }) {
  const openDoc = useOpenDocument();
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
          <Button size="sm" onClick={() => openDoc(`/tickets/${t.id}/report.pdf`)}>
            Informe PDF
          </Button>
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
  const mf = useForm({ hours: '0', minutes: '30', description: '', date: '' });
  const start = useAction(() => api.post(`/tickets/${t.id}/time/start`), { success: 'Cronómetro iniciado', invalidate: inv(t.id) });
  const stop = useAction(() => api.post(`/tickets/${t.id}/time/stop`, { description: stopDesc || null }), {
    success: 'Tiempo registrado',
    invalidate: inv(t.id),
    onSuccess: () => setStopDesc(''),
  });
  const addManual = useAction(
    () =>
      api.post(`/tickets/${t.id}/time`, {
        minutes: Number(mf.values.hours) * 60 + Number(mf.values.minutes),
        description: mf.values.description || null,
        startedAt: mf.values.date || undefined,
      }),
    { success: 'Tiempo añadido', invalidate: inv(t.id), onSuccess: () => setManual(false) },
  );
  const del = useAction((id: string) => api.del(`/tickets/${t.id}/time/${id}`), { invalidate: inv(t.id) });

  return (
    <Card
      title="Control de tiempos"
      actions={
        <span className="text-xs text-slate-500">Total {fmtMinutes(t.totals.minutes)}</span>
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
                  {e.user.name} · {fmtDateTime(e.startedAt)}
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
        </div>
      </Modal>
    </Card>
  );
}

function Materials({ ticket: t, canWork }: { ticket: TicketDetail; canWork: boolean }) {
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const del = useAction((id: string) => api.del(`/tickets/${t.id}/materials/${id}`), { success: 'Material retirado', invalidate: inv(t.id) });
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
        empty={<EmptyState title="Sin materiales" description="Anote las piezas y materiales usados; al crear el presupuesto se proponen como líneas." />}
        columns={[
          { header: 'Material', cell: (r) => r.description },
          { header: 'Cant.', align: 'right', cell: (r) => r.quantity },
          { header: 'Precio orientativo', align: 'right', cell: (r) => (r.unitPrice ? fmtMoney(r.unitPrice) : '—') },
          { header: 'Añadido', cell: (r) => <span className="text-xs text-slate-500">{r.addedBy?.name} · {fmtDate(r.createdAt)}</span> },
          {
            header: '',
            align: 'right',
            cell: (r) =>
              canWork && (
                <button
                  className="text-slate-300 hover:text-red-600"
                  aria-label="Quitar material"
                  onClick={async () => (await confirm({ title: 'Quitar material', message: r.description, danger: true })).confirmed && del.mutate(r.id)}
                >
                  <Trash className="size-4" />
                </button>
              ),
          },
        ]}
      />
      <AddMaterialModal ticket={t} open={open} onClose={() => setOpen(false)} />
    </Card>
  );
}

function AddMaterialModal({ ticket: t, open, onClose }: { ticket: TicketDetail; open: boolean; onClose: () => void }) {
  const f = useForm({ quantity: '1', unitPrice: '', description: '' });
  const add = useAction(
    () =>
      api.post(`/tickets/${t.id}/materials`, {
        description: f.values.description,
        quantity: Number(f.values.quantity),
        unitPrice: f.values.unitPrice === '' ? undefined : Number(f.values.unitPrice.replace(',', '.')),
      }),
    {
      success: 'Material añadido',
      invalidate: inv(t.id),
      onSuccess: () => {
        f.reset();
        onClose();
      },
    },
  );
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Añadir material"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={add.isPending} disabled={!f.values.description.trim() || Number(f.values.quantity) < 1} onClick={() => add.mutate()}>
            Añadir
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Input wrapperClassName="col-span-2" label="Descripción" required placeholder="Pieza, material o repuesto usado" autoFocus {...f.bind('description')} />
        <Input label="Cantidad" type="number" min={1} {...f.bind('quantity')} />
        <Input label="Precio orientativo (€)" inputMode="decimal" hint="Opcional, para el presupuesto" {...f.bind('unitPrice')} />
      </div>
    </Modal>
  );
}
