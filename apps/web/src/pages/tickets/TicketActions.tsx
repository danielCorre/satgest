import { useState } from 'react';
import { Eye, EyeOff, Lock, Trash } from 'lucide-react';
import { SignaturePad } from '@/components/SignaturePad';
import { useConfirm } from '@/components/feedback';
import { Alert, Button, Checkbox, Input, Modal, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { toInputDate } from '@/lib/format';
import { clean, useAction, useForm } from '@/lib/hooks';
import { ACCESS_CODE_TYPE, INCIDENT, PRIORITY, options } from '@/lib/labels';
import { toOptions, useBranches, useDepartments, useSettings, useTechnicians } from '@/lib/queries';
import type { TicketDetail, Transition } from './types';

const inv = (id: string) => [['ticket', id], ['tickets'], ['dashboard'], ['workshop'], ['notifications'], ['timer']];

/** Cambio de estado con comentario (obligatorio en cancelaciones, no reparable, retrocesos…). */
export function StatusModal({ ticket, transition, onClose }: { ticket: TicketDetail; transition: Transition | null; onClose: () => void }) {
  const [comment, setComment] = useState('');
  const [notify, setNotify] = useState(true);
  const m = useAction(() => api.post(`/tickets/${ticket.id}/status`, { status: transition!.to, comment: comment || null, notify }), {
    success: `Estado cambiado a «${transition?.label}»`,
    invalidate: inv(ticket.id),
    onSuccess: () => {
      setComment('');
      onClose();
    },
  });
  return (
    <Modal
      open={!!transition}
      onClose={onClose}
      title={`Cambiar a «${transition?.label}»`}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant={transition?.to === 'CANCELADO' || transition?.to === 'NO_REPARABLE' ? 'danger' : 'primary'} loading={m.isPending} disabled={transition?.requiresComment && !comment.trim()} onClick={() => m.mutate()}>
            Confirmar cambio
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Textarea label={transition?.requiresComment ? 'Motivo (obligatorio)' : 'Comentario (opcional)'} required={transition?.requiresComment} value={comment} onChange={(e) => setComment(e.target.value)} autoFocus />
        <Checkbox label="Avisar al cliente si este cambio tiene notificación asociada" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
      </div>
    </Modal>
  );
}

export function AssignModal({ ticket, open, onClose }: { ticket: TicketDetail; open: boolean; onClose: () => void }) {
  const techs = useTechnicians();
  const [techId, setTechId] = useState(ticket.assignedTech?.id ?? '');
  const [comment, setComment] = useState('');
  const m = useAction(() => api.post(`/tickets/${ticket.id}/assign`, { techId: techId || null, comment: comment || null }), {
    success: 'Asignación actualizada',
    invalidate: inv(ticket.id),
    onSuccess: onClose,
  });
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Asignar técnico"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Select label="Técnico" placeholder="Sin asignar" options={toOptions(techs.data)} value={techId} onChange={(e) => setTechId(e.target.value)} />
        <Textarea label="Indicaciones para el técnico (opcional)" value={comment} onChange={(e) => setComment(e.target.value)} />
        <p className="text-xs text-slate-500">El técnico recibirá un aviso y deberá aceptar el trabajo.</p>
      </div>
    </Modal>
  );
}

export function QcModal({ ticket, open, onClose }: { ticket: TicketDetail; open: boolean; onClose: () => void }) {
  const [notes, setNotes] = useState('');
  const m = useAction((approved: boolean) => api.post(`/tickets/${ticket.id}/qc`, { approved, notes: notes || null }), {
    success: 'Control de calidad registrado',
    invalidate: inv(ticket.id),
    onSuccess: onClose,
  });
  const failedTests = ticket.tests.filter((t) => !t.passed).length;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Control de calidad"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="danger" loading={m.isPending && m.variables === false} disabled={!notes.trim()} onClick={() => m.mutate(false)}>
            No superado (volver a reparación)
          </Button>
          <Button variant="success" loading={m.isPending && m.variables === true} onClick={() => m.mutate(true)}>
            Superado: listo para recoger
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>Revise la reparación antes de avisar al cliente:</p>
        <ul className="list-inside list-disc text-slate-600">
          <li>
            Pruebas registradas: {ticket.tests.length} {failedTests > 0 && <span className="font-semibold text-red-600">({failedTests} fallidas)</span>}
          </li>
          <li>Solución documentada: {ticket.technicalReport?.solution ? 'sí' : <span className="font-semibold text-orange-600">no</span>}</li>
          <li>Accesorios a devolver: {ticket.accessoriesReceived || 'ninguno'}</li>
        </ul>
        <Textarea label="Observaciones (obligatorias si no se supera)" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <p className="text-xs text-slate-500">Al superarlo, el ticket pasa a «Pendiente de recogida» y se avisa al cliente.</p>
      </div>
    </Modal>
  );
}

export function DeliverModal({ ticket, open, onClose }: { ticket: TicketDetail; open: boolean; onClose: () => void }) {
  const settings = useSettings();
  const [name, setName] = useState(ticket.client.name);
  const [doc, setDoc] = useState('');
  const [notes, setNotes] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [createWarranty, setCreateWarranty] = useState(true);
  const [warrantyDays, setWarrantyDays] = useState<string>('');
  const [notify, setNotify] = useState(true);
  const [result, setResult] = useState<{ pendingInvoices: number } | null>(null);
  const repaired = ticket.outcome === 'REPARADO' || ticket.status === 'PENDIENTE_RECOGIDA';
  const m = useAction(
    () =>
      api.post<{ pendingInvoices: number }>(`/tickets/${ticket.id}/deliver`, {
        deliveredToName: name,
        deliveredToDocument: doc || null,
        deliveryNotes: notes || null,
        signature,
        createWarranty,
        warrantyDays: warrantyDays ? Number(warrantyDays) : undefined,
        notify,
      }),
    { success: 'Equipo entregado', invalidate: inv(ticket.id), onSuccess: (r) => setResult(r) },
  );
  const unpaid = ticket.invoices.filter((i) => i.status === 'EMITIDA' && i.paymentStatus !== 'PAGADA');
  return (
    <Modal
      open={open}
      onClose={() => {
        setResult(null);
        onClose();
      }}
      size="lg"
      title={`Entrega del equipo · ${ticket.number}`}
      footer={
        result ? (
          <>
            <a href={`/api/tickets/${ticket.id}/delivery.pdf`} target="_blank" rel="noreferrer">
              <Button variant="primary">Imprimir justificante de entrega</Button>
            </a>
            <Button
              onClick={() => {
                setResult(null);
                onClose();
              }}
            >
              Cerrar
            </Button>
          </>
        ) : (
          <>
            <Button onClick={onClose}>Cancelar</Button>
            <Button variant="success" loading={m.isPending} disabled={!name.trim()} onClick={() => m.mutate()}>
              Confirmar entrega
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3">
          <Alert tone="green" title="Entrega registrada">
            El equipo consta como entregado a {name}.
          </Alert>
          {result.pendingInvoices > 0 && <Alert tone="orange">Hay {result.pendingInvoices} factura(s) de esta reparación pendientes de cobro.</Alert>}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {unpaid.length > 0 && (
            <Alert tone="orange" className="sm:col-span-2" title="Facturas pendientes de cobro">
              {unpaid.map((i) => i.number).join(', ')}. Registre el cobro en la factura antes o después de la entrega.
            </Alert>
          )}
          {ticket.invoices.length === 0 && ticket.status === 'PENDIENTE_RECOGIDA' && !ticket.isWarranty && (
            <Alert tone="blue" className="sm:col-span-2">
              Esta reparación aún no tiene factura. Puede generarla desde la pestaña «Presupuestos y facturas».
            </Alert>
          )}
          <Input label="Recoge" required value={name} onChange={(e) => setName(e.target.value)} error={m.fieldErrors.deliveredToName} />
          <Input label="DNI de quien recoge" value={doc} onChange={(e) => setDoc(e.target.value)} />
          <Textarea wrapperClassName="sm:col-span-2" label="Observaciones de la entrega" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          {ticket.accessoriesReceived && (
            <Alert tone="blue" className="sm:col-span-2">
              Accesorios a devolver: <b>{ticket.accessoriesReceived}</b>
            </Alert>
          )}
          {repaired && !ticket.isWarranty && (
            <div className="flex flex-wrap items-end gap-3 sm:col-span-2">
              <Checkbox label="Generar garantía de la reparación" checked={createWarranty} onChange={(e) => setCreateWarranty(e.target.checked)} />
              {createWarranty && (
                <Input wrapperClassName="w-40" label="Días de garantía" type="number" min={1} placeholder={String(settings.data?.warrantyDays ?? 90)} value={warrantyDays} onChange={(e) => setWarrantyDays(e.target.value)} />
              )}
            </div>
          )}
          <div className="sm:col-span-2">
            <p className="label">Firma de quien recoge</p>
            <SignaturePad onChange={setSignature} height={160} />
          </div>
          <Checkbox className="sm:col-span-2" label="Enviar aviso de entrega al cliente" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        </div>
      )}
    </Modal>
  );
}

export function EditTicketModal({ ticket, open, onClose }: { ticket: TicketDetail; open: boolean; onClose: () => void }) {
  const { can } = useAuth();
  const full = can('tickets.update');
  const branches = useBranches();
  const depts = useDepartments();
  const f = useForm({
    incidentType: ticket.incidentType,
    priority: ticket.priority as string,
    problemDescription: ticket.problemDescription,
    initialDiagnosis: ticket.initialDiagnosis ?? '',
    accessoriesReceived: ticket.accessoriesReceived ?? '',
    conservationState: ticket.conservationState ?? '',
    internalNotes: ticket.internalNotes ?? '',
    publicNotes: ticket.publicNotes ?? '',
    estimatedDate: toInputDate(ticket.estimatedDate),
    authorizedAmount: ticket.authorizedAmount === null ? '' : String(ticket.authorizedAmount),
    dataBackupRequested: ticket.dataBackupRequested,
    departmentId: ticket.departmentId ?? '',
    branchId: ticket.branchId ?? '',
    delayReason: '',
    notifyDelay: true,
  });
  const v = f.values;
  const later = !!v.estimatedDate && !!ticket.estimatedDate && v.estimatedDate > toInputDate(ticket.estimatedDate);
  const m = useAction(
    () => {
      const techOnly = {
        initialDiagnosis: v.initialDiagnosis,
        internalNotes: v.internalNotes,
        publicNotes: v.publicNotes,
        estimatedDate: v.estimatedDate,
        notifyDelay: later ? v.notifyDelay : undefined,
        delayReason: later ? v.delayReason : undefined,
      };
      const payload = full
        ? {
            ...techOnly,
            incidentType: v.incidentType,
            priority: v.priority,
            problemDescription: v.problemDescription,
            accessoriesReceived: v.accessoriesReceived,
            conservationState: v.conservationState,
            authorizedAmount: v.authorizedAmount === '' ? null : Number(v.authorizedAmount),
            dataBackupRequested: v.dataBackupRequested,
            departmentId: v.departmentId,
            branchId: v.branchId,
          }
        : techOnly;
      return api.patch(`/tickets/${ticket.id}`, clean(payload));
    },
    { success: 'Datos actualizados', invalidate: inv(ticket.id), onSuccess: onClose },
  );
  const b = f.bind;
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title="Editar datos de la reparación"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        {full && (
          <>
            <Select label="Tipo de incidencia" options={options(INCIDENT)} {...b('incidentType')} />
            <Select label="Prioridad" options={options(PRIORITY)} {...b('priority')} />
            <Textarea wrapperClassName="sm:col-span-2" label="Avería declarada" rows={3} {...b('problemDescription')} error={m.fieldErrors.problemDescription} />
          </>
        )}
        <Textarea wrapperClassName="sm:col-span-2" label="Diagnóstico inicial" rows={2} {...b('initialDiagnosis')} />
        {full && (
          <>
            <Textarea label="Accesorios entregados" rows={2} {...b('accessoriesReceived')} />
            <Textarea label="Estado de conservación" rows={2} {...b('conservationState')} />
          </>
        )}
        <Input label="Fecha estimada" type="date" {...b('estimatedDate')} />
        {full && <Input label="Importe autorizado sin presupuesto (€)" type="number" min={0} step="0.01" {...b('authorizedAmount')} />}
        {later && (
          <div className="space-y-2 rounded-md border border-orange-200 bg-orange-50 p-3 sm:col-span-2">
            <Input label="Motivo del retraso (se comunicará al cliente)" {...b('delayReason')} />
            <Checkbox label="Avisar al cliente del retraso" checked={v.notifyDelay} onChange={(e) => f.set('notifyDelay', e.target.checked)} />
          </div>
        )}
        {full && (branches.data?.length ?? 0) > 1 && <Select label="Sucursal" options={toOptions(branches.data)} {...b('branchId')} />}
        {full && (depts.data?.length ?? 0) > 0 && <Select label="Departamento" placeholder="—" options={toOptions(depts.data)} {...b('departmentId')} />}
        <Textarea wrapperClassName="sm:col-span-2" label="Notas internas" rows={2} {...b('internalNotes')} />
        <Textarea wrapperClassName="sm:col-span-2" label="Observaciones visibles para el cliente" rows={2} {...b('publicNotes')} />
        {full && <Checkbox className="sm:col-span-2" label="El cliente solicita copia de seguridad de datos" checked={v.dataBackupRequested} onChange={(e) => f.set('dataBackupRequested', e.target.checked)} />}
      </div>
    </Modal>
  );
}

/** Panel del código de acceso: consulta auditada, alta/modificación y borrado. */
export function AccessCodePanel({ ticket }: { ticket: TicketDetail }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [revealed, setRevealed] = useState<{ type: string; code: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [type, setType] = useState('PIN');
  const [code, setCode] = useState('');
  const reveal = useAction(() => api.get<{ type: string; code: string }>(`/tickets/${ticket.id}/access-code`), {
    onSuccess: (r) => {
      setRevealed(r);
      setTimeout(() => setRevealed(null), 60_000);
    },
    invalidate: [['ticket', ticket.id]],
  });
  const save = useAction(() => api.put(`/tickets/${ticket.id}/access-code`, { type, code }), {
    success: 'Código guardado cifrado',
    invalidate: [['ticket', ticket.id]],
    onSuccess: () => {
      setEditing(false);
      setCode('');
      setRevealed(null);
    },
  });
  const remove = useAction(() => api.del(`/tickets/${ticket.id}/access-code`), {
    success: 'Código eliminado',
    invalidate: [['ticket', ticket.id]],
    onSuccess: () => setRevealed(null),
  });
  const closed = ['ENTREGADO', 'CANCELADO'].includes(ticket.status);
  const canDelete = can('tickets.accessCode.manage') || (can('tech.work') && ticket.canViewAccessCode);

  return (
    <div className="rounded-md border border-orange-200 bg-orange-50/50 p-3">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-orange-800">
        <Lock className="size-3.5" /> Código de acceso al equipo
      </p>
      {ticket.hasAccessCode ? (
        <div className="mt-2 space-y-2">
          <p className="text-sm">
            {ACCESS_CODE_TYPE[ticket.accessCodeType ?? 'OTRO']}:{' '}
            {revealed ? <code className="rounded bg-white px-2 py-0.5 font-mono text-base tracking-wider ring-1 ring-orange-200">{revealed.code}</code> : <span className="tracking-widest text-slate-400">••••••</span>}
          </p>
          <div className="flex flex-wrap gap-1">
            {ticket.canViewAccessCode &&
              (revealed ? (
                <Button size="sm" icon={<EyeOff className="size-3.5" />} onClick={() => setRevealed(null)}>
                  Ocultar
                </Button>
              ) : (
                <Button size="sm" icon={<Eye className="size-3.5" />} loading={reveal.isPending} onClick={() => reveal.mutate()}>
                  Ver código
                </Button>
              ))}
            {can('tickets.accessCode.manage') && !closed && (
              <Button size="sm" onClick={() => setEditing(true)}>
                Cambiar
              </Button>
            )}
            {canDelete && (
              <Button
                size="sm"
                variant="ghost"
                className="text-red-600"
                icon={<Trash className="size-3.5" />}
                onClick={async () => {
                  if ((await confirm({ title: 'Eliminar código de acceso', message: 'Se borrará definitivamente. Hágalo cuando ya no sea necesario.', danger: true, confirmLabel: 'Eliminar' })).confirmed) remove.mutate();
                }}
              >
                Eliminar
              </Button>
            )}
          </div>
          <p className="text-[11px] text-slate-500">Cada consulta queda registrada en la auditoría. {!ticket.canViewAccessCode && 'Solo el técnico asignado y responsables pueden verlo.'}</p>
        </div>
      ) : (
        <div className="mt-1 text-sm text-slate-600">
          {ticket.accessCodeRemovedAt ? 'Eliminado (ya no era necesario).' : 'No facilitado.'}
          {can('tickets.accessCode.manage') && !closed && (
            <Button size="sm" className="ml-2" onClick={() => setEditing(true)}>
              Registrar
            </Button>
          )}
        </div>
      )}
      <Modal
        open={editing}
        onClose={() => setEditing(false)}
        title="Código de acceso"
        size="sm"
        footer={
          <>
            <Button onClick={() => setEditing(false)}>Cancelar</Button>
            <Button variant="primary" loading={save.isPending} disabled={!code} onClick={() => save.mutate()}>
              Guardar cifrado
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Select label="Tipo" options={options(ACCESS_CODE_TYPE)} value={type} onChange={(e) => setType(e.target.value)} />
          <Input label="Código" type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} hint="Para patrones, indique la secuencia de puntos (p. ej. 1-5-9-6)." />
        </div>
      </Modal>
    </div>
  );
}
