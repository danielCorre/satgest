import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { CalendarDays, ChevronLeft, ChevronRight, MapPin, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useConfirm } from '@/components/feedback';
import { ClientPicker, type Client } from '@/components/forms';
import { Badge, Button, ErrorState, Input, Loading, Modal, PageHeader, Select, Textarea } from '@/components/ui';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtTime, toInputDate } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { APPOINTMENT_STATUS, APPOINTMENT_STATUS_TONE, APPOINTMENT_TYPE, options } from '@/lib/labels';
import { toOptions, useTechnicians } from '@/lib/queries';

interface Appointment {
  id: string;
  title: string;
  type: string;
  status: string;
  startAt: string;
  endAt: string;
  location: string | null;
  notes: string | null;
  technicianId: string | null;
  clientId: string | null;
  ticketId: string | null;
  technician: { id: string; name: string; color: string | null } | null;
  client: { id: string; name: string; phone: string | null } | null;
  ticket: { id: string; number: string } | null;
  createdBy: { name: string };
}

const startOfWeek = (d: Date) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const dow = (x.getDay() + 6) % 7; // lunes = 0
  x.setDate(x.getDate() - dow);
  return x;
};
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const weekdayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'short' });
const rangeFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });

export function AgendaPage() {
  const { can, user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const techs = useTechnicians();
  const [anchor, setAnchor] = useState(() => (sp.get('fecha') ? new Date(sp.get('fecha')!) : new Date()));
  const [tech, setTech] = useState(() => (user?.role === 'TECNICO' ? user.id : ''));
  const [editing, setEditing] = useState<Appointment | 'new' | null>(sp.get('nueva') ? 'new' : null);
  const [newDate, setNewDate] = useState<Date | null>(null);
  const from = startOfWeek(anchor);
  const to = addDays(from, 7);
  const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
  const q = useQuery({
    queryKey: ['appointments', from.toISOString(), tech],
    queryFn: () => api.get<Appointment[]>('/appointments', { from: from.toISOString(), to: to.toISOString(), technicianId: tech }),
  });
  const byDay = useMemo(() => days.map((d) => (q.data ?? []).filter((a) => sameDay(new Date(a.startAt), d))), [q.data, from.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = new Date();

  return (
    <>
      <PageHeader
        title="Agenda y citas"
        subtitle={`Semana del ${rangeFmt.format(from)} al ${rangeFmt.format(addDays(from, 6))}`}
        actions={
          <>
            <div className="inline-flex items-center rounded-md border border-slate-300 bg-white">
              <button className="p-2 hover:bg-slate-50" aria-label="Semana anterior" onClick={() => setAnchor(addDays(anchor, -7))}>
                <ChevronLeft className="size-4" />
              </button>
              <button className="border-x border-slate-200 px-3 py-1.5 text-sm hover:bg-slate-50" onClick={() => setAnchor(new Date())}>
                Hoy
              </button>
              <button className="p-2 hover:bg-slate-50" aria-label="Semana siguiente" onClick={() => setAnchor(addDays(anchor, 7))}>
                <ChevronRight className="size-4" />
              </button>
            </div>
            <input type="date" className="input w-40" value={toInputDate(anchor)} onChange={(e) => e.target.value && setAnchor(new Date(e.target.value))} aria-label="Ir a fecha" />
            <Select className="w-52" value={tech} onChange={(e) => setTech(e.target.value)} placeholder="Todos los técnicos" options={[{ value: 'none', label: 'Sin técnico asignado' }, ...toOptions(techs.data)]} />
            {can('appointments.manage') && (
              <Button
                variant="primary"
                icon={<Plus className="size-4" />}
                onClick={() => {
                  setNewDate(null);
                  setEditing('new');
                }}
              >
                Nueva cita
              </Button>
            )}
          </>
        }
      />
      {q.isError ? (
        <ErrorState error={q.error} retry={q.refetch} />
      ) : q.isLoading ? (
        <Loading />
      ) : (
        <div className="grid gap-2 md:grid-cols-7">
          {days.map((d, i) => (
            <div key={d.toISOString()} className={clsx('flex min-h-40 flex-col rounded-lg border bg-white', sameDay(d, today) ? 'border-action-400 ring-1 ring-action-200' : 'border-slate-200', i >= 5 && 'bg-slate-50')}>
              <div className="flex items-center justify-between border-b border-slate-100 px-2 py-1.5">
                <span className={clsx('text-xs font-semibold capitalize', sameDay(d, today) ? 'text-action-700' : 'text-slate-600')}>{weekdayFmt.format(d)}</span>
                {can('appointments.manage') && (
                  <button
                    className="rounded p-0.5 text-slate-400 hover:bg-action-50 hover:text-action-700"
                    aria-label="Nueva cita este día"
                    onClick={() => {
                      setNewDate(d);
                      setEditing('new');
                    }}
                  >
                    <Plus className="size-3.5" />
                  </button>
                )}
              </div>
              <div className="flex flex-1 flex-col gap-1.5 p-1.5">
                {byDay[i]!.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => setEditing(a)}
                    className={clsx('rounded-md border-l-4 bg-slate-50 px-2 py-1.5 text-left text-xs hover:bg-action-50', ['CANCELADA', 'NO_PRESENTADO'].includes(a.status) && 'opacity-50 line-through')}
                    style={{ borderLeftColor: a.technician?.color ?? '#94a3b8' }}
                  >
                    <p className="font-semibold text-slate-800">
                      {fmtTime(a.startAt)}–{fmtTime(a.endAt)}
                    </p>
                    <p className="truncate font-medium">{a.title}</p>
                    <p className="truncate text-slate-500">{APPOINTMENT_TYPE[a.type]}{a.client && ` · ${a.client.name}`}</p>
                    {a.technician && <p className="truncate text-slate-500">{a.technician.name}</p>}
                  </button>
                ))}
                {byDay[i]!.length === 0 && <p className="m-auto text-xs text-slate-300">—</p>}
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && (
        <AppointmentModal
          appointment={editing === 'new' ? null : editing}
          defaults={{ date: newDate, technicianId: tech && tech !== 'none' ? tech : '', ticketId: sp.get('ticket'), clientId: sp.get('cliente') }}
          onClose={() => {
            setEditing(null);
            if (sp.get('nueva')) setSp({}, { replace: true });
          }}
        />
      )}
    </>
  );
}

function AppointmentModal({ appointment: a, defaults, onClose }: { appointment: Appointment | null; defaults: { date: Date | null; technicianId: string; ticketId: string | null; clientId: string | null }; onClose: () => void }) {
  const { can } = useAuth();
  const confirm = useConfirm();
  const techs = useTechnicians();
  const readOnly = !can('appointments.manage');
  const base = defaults.date ?? new Date();
  const [v, setV] = useState({
    title: a?.title ?? '',
    type: a?.type ?? 'RECEPCION',
    status: a?.status ?? 'PROGRAMADA',
    date: toInputDate(a?.startAt ?? base),
    start: a ? fmtTime(a.startAt) : '10:00',
    end: a ? fmtTime(a.endAt) : '10:30',
    location: a?.location ?? '',
    notes: a?.notes ?? '',
    technicianId: a?.technicianId ?? defaults.technicianId,
    ticketId: a?.ticketId ?? defaults.ticketId ?? '',
  });
  const [client, setClient] = useState<Pick<Client, 'id' | 'name' | 'code'> | null>(a?.client ? { id: a.client.id, name: a.client.name, code: '' } : null);
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));

  // Precarga desde la ficha de reparación (?nueva=1&ticket=…&cliente=…).
  const preTicket = useQuery({
    queryKey: ['ticket', defaults.ticketId, 'brief'],
    queryFn: () => api.get<{ id: string; number: string; client: { id: string; name: string; code: string } }>(`/tickets/${defaults.ticketId}`),
    enabled: !a && Boolean(defaults.ticketId),
  });
  useEffect(() => {
    if (preTicket.data && !client) {
      setClient(preTicket.data.client);
      if (!v.title) set({ title: `Reparación ${preTicket.data.number}` });
    }
  }, [preTicket.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const payload = (force: boolean) => ({
    title: v.title,
    type: v.type,
    status: v.status,
    startAt: new Date(`${v.date}T${v.start}`).toISOString(),
    endAt: new Date(`${v.date}T${v.end}`).toISOString(),
    location: v.location || null,
    notes: v.notes || null,
    technicianId: v.technicianId || null,
    clientId: client?.id ?? null,
    ticketId: v.ticketId || null,
    force,
  });
  const save = useAction((force: boolean) => (a ? api.patch(`/appointments/${a.id}`, payload(force)) : api.post('/appointments', payload(force))), {
    success: a ? 'Cita actualizada' : 'Cita creada',
    invalidate: [['appointments']],
    onSuccess: onClose,
    onError: async (e) => {
      // Solape de horario con otra cita del técnico: permitir confirmarlo expresamente.
      if (e instanceof ApiError && e.status === 409 && /ya tiene una cita/.test(e.message)) {
        const r = await confirm({ title: 'Solapamiento de citas', message: `${e.message}. ¿Desea guardarla igualmente?`, confirmLabel: 'Guardar igualmente' });
        if (r.confirmed) save.mutate(true);
      }
    },
  });
  const remove = useAction(() => api.del(`/appointments/${a!.id}`), { success: 'Cita eliminada', invalidate: [['appointments']], onSuccess: onClose });

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={a ? (readOnly ? a.title : 'Editar cita') : 'Nueva cita'}
      footer={
        readOnly ? (
          <Button onClick={onClose}>Cerrar</Button>
        ) : (
          <>
            {a && (
              <Button
                variant="ghost"
                className="mr-auto text-red-600"
                onClick={async () => {
                  const r = await confirm({ title: 'Eliminar cita', message: 'Si la cita no se celebró, es preferible marcarla como cancelada para conservar el registro.', confirmLabel: 'Eliminar', danger: true });
                  if (r.confirmed) remove.mutate();
                }}
              >
                Eliminar
              </Button>
            )}
            <Button onClick={onClose}>Cancelar</Button>
            <Button variant="primary" loading={save.isPending} onClick={() => save.mutate(false)}>
              Guardar
            </Button>
          </>
        )
      }
    >
      <fieldset disabled={readOnly} className="grid gap-3 sm:grid-cols-3">
        <Input wrapperClassName="sm:col-span-2" label="Título" required value={v.title} onChange={(e) => set({ title: e.target.value })} error={save.fieldErrors.title} />
        <Select label="Tipo" value={v.type} onChange={(e) => set({ type: e.target.value })} options={options(APPOINTMENT_TYPE)} />
        <Input label="Fecha" type="date" required value={v.date} onChange={(e) => set({ date: e.target.value })} />
        <Input label="Inicio" type="time" required value={v.start} onChange={(e) => set({ start: e.target.value })} />
        <Input label="Fin" type="time" required value={v.end} onChange={(e) => set({ end: e.target.value })} error={save.fieldErrors.endAt} />
        <Select label="Técnico" value={v.technicianId} onChange={(e) => set({ technicianId: e.target.value })} placeholder="Sin asignar" options={toOptions(techs.data)} />
        <Select label="Estado" value={v.status} onChange={(e) => set({ status: e.target.value })} options={options(APPOINTMENT_STATUS)} />
        <Input label="Lugar" value={v.location} onChange={(e) => set({ location: e.target.value })} placeholder={v.type === 'VISITA_DOMICILIO' ? 'Dirección del cliente' : 'Mostrador, taller…'} />
        <div className="sm:col-span-3">{readOnly ? <p className="text-sm">Cliente: {client?.name ?? '—'}</p> : <ClientPicker value={client} onChange={setClient} />}</div>
        <Textarea wrapperClassName="sm:col-span-3" label="Notas" rows={3} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
      </fieldset>
      {a && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500">
          <Badge tone={APPOINTMENT_STATUS_TONE[a.status]}>{APPOINTMENT_STATUS[a.status]}</Badge>
          {a.ticket && (
            <Link className="link" to={`/tickets/${a.ticket.id}`}>
              Reparación {a.ticket.number}
            </Link>
          )}
          {a.client?.phone && <a className="link" href={`tel:${a.client.phone}`}>{a.client.phone}</a>}
          {a.location && (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3" /> {a.location}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <CalendarDays className="size-3" /> creada por {a.createdBy.name}
          </span>
        </div>
      )}
      {!a && preTicket.data && <p className="mt-3 text-xs text-slate-500">Vinculada a la reparación {preTicket.data.number}.</p>}
    </Modal>
  );
}

