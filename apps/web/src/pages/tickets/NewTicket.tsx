import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Check, KeyRound, Lock, Monitor, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ClientFormModal, ClientPicker, DeviceFormModal, type Client, type Device } from '@/components/forms';
import { SignaturePad } from '@/components/SignaturePad';
import { Alert, Badge, Button, Card, Checkbox, DefinitionList, Input, PageHeader, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtMoney } from '@/lib/format';
import { clean, useAction, useForm } from '@/lib/hooks';
import { ACCESS_CODE_TYPE, INCIDENT, PRIORITY, options } from '@/lib/labels';
import { toOptions, useDepartments, useSettings, useTechnicians } from '@/lib/queries';

interface DeviceDetail extends Device {
  warranties: { id: string; status: string; endDate: string; ticket: { id: string; number: string } }[];
  tickets: { id: string; number: string; status: string }[];
}

const STEPS = ['Cliente', 'Equipo', 'Incidencia', 'Confirmación'];

export function NewTicketPage() {
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const { can } = useAuth();
  const settings = useSettings();
  const techs = useTechnicians();
  const depts = useDepartments();
  const [step, setStep] = useState(0);
  const [client, setClient] = useState<Pick<Client, 'id' | 'name' | 'code'> | null>(null);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [newClient, setNewClient] = useState(false);
  const [newDevice, setNewDevice] = useState(false);
  const [signature, setSignature] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);

  // Cliente preseleccionado desde su ficha (?cliente=ID).
  const preset = sp.get('cliente');
  const presetQ = useQuery({ queryKey: ['client', preset], queryFn: () => api.get<Client>(`/clients/${preset}`), enabled: !!preset && !client });
  useEffect(() => {
    if (presetQ.data && !client) {
      setClient(presetQ.data);
      setStep(1);
    }
  }, [presetQ.data, client]);

  const devices = useQuery({
    queryKey: ['devices', { clientId: client?.id }],
    queryFn: () => api.get<{ items: (Device & { _count: { tickets: number } })[] }>('/devices', { clientId: client!.id, pageSize: 100 }),
    enabled: !!client,
  });
  const device = useQuery({ queryKey: ['device', deviceId], queryFn: () => api.get<DeviceDetail>(`/devices/${deviceId}`), enabled: !!deviceId });
  const activeWarranty = device.data?.warranties.find((w) => w.status === 'ACTIVA' && new Date(w.endDate) >= new Date());
  const openTicket = device.data?.tickets.find((t) => !['ENTREGADO', 'CANCELADO'].includes(t.status));

  const f = useForm({
    incidentType: 'HARDWARE',
    priority: 'NORMAL',
    problemDescription: '',
    initialDiagnosis: '',
    accessoriesReceived: '',
    conservationState: '',
    accessCodeType: 'PIN',
    accessCode: '',
    dataBackupRequested: false,
    authorizedAmount: '',
    estimatedDate: '',
    assignedTechId: '',
    departmentId: '',
    internalNotes: '',
    publicNotes: '',
    useWarranty: false,
    notifyClient: true,
  });

  // Accesorios y estado físico por defecto: los de la ficha del equipo.
  useEffect(() => {
    if (device.data) {
      f.setValues((v) => ({ ...v, accessoriesReceived: device.data!.accessories ?? '', conservationState: device.data!.physicalCondition ?? '', useWarranty: !!activeWarranty }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device.data?.id]);

  const create = useAction(
    () => {
      const v = f.values;
      return api.post<{ id: string; number: string }>(
        '/tickets',
        clean({
          clientId: client!.id,
          deviceId,
          incidentType: v.incidentType,
          priority: v.priority,
          problemDescription: v.problemDescription,
          initialDiagnosis: v.initialDiagnosis,
          accessoriesReceived: v.accessoriesReceived,
          conservationState: v.conservationState,
          accessCodeType: v.accessCode ? v.accessCodeType : null,
          accessCode: v.accessCode,
          dataBackupRequested: v.dataBackupRequested,
          authorizedAmount: v.authorizedAmount === '' ? null : Number(v.authorizedAmount),
          estimatedDate: v.estimatedDate,
          assignedTechId: v.assignedTechId,
          departmentId: v.departmentId,
          internalNotes: v.internalNotes,
          publicNotes: v.publicNotes,
          warrantyClaimId: v.useWarranty && activeWarranty ? activeWarranty.id : null,
          notifyClient: v.notifyClient,
          receptionSignature: signature,
        }),
      );
    },
    { success: (t) => `Reparación ${t.number} registrada`, invalidate: [['tickets'], ['dashboard']], onSuccess: (t) => navigate(`/tickets/${t.id}?creado=1`) },
  );
  const err = create.fieldErrors;
  const b = f.bind;
  const canNext = [!!client, !!deviceId, f.values.problemDescription.trim().length > 0, true][step];

  const selectedDevice = devices.data?.items.find((d) => d.id === deviceId);
  const defaultDays = settings.data?.defaultRepairDays ?? 7;

  return (
    <>
      <PageHeader
        back={
          <Link to="/tickets" className="mb-1 inline-block text-xs link">
            ← Reparaciones
          </Link>
        }
        title="Recepción de equipo"
        subtitle="Registro de una nueva reparación"
      />
      <ol className="mb-5 grid grid-cols-4 gap-2">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              disabled={i > step}
              onClick={() => setStep(i)}
              className={clsx(
                'flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm',
                i === step ? 'border-action-500 bg-action-50 font-semibold text-action-700' : i < step ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-400',
              )}
            >
              <span className={clsx('flex size-6 shrink-0 items-center justify-center rounded-full text-xs', i < step ? 'bg-emerald-600 text-white' : i === step ? 'bg-action-600 text-white' : 'bg-slate-200')}>
                {i < step ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className="hidden sm:inline">{s}</span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <Card title="¿Quién entrega el equipo?">
          <div className="max-w-xl space-y-3">
            <ClientPicker
              value={client}
              onChange={(c) => {
                setClient(c);
                setDeviceId(null);
              }}
              onCreate={can('clients.create') ? () => setNewClient(true) : undefined}
            />
            {can('clients.create') && !client && (
              <Button icon={<Plus className="size-4" />} onClick={() => setNewClient(true)}>
                Crear cliente nuevo
              </Button>
            )}
          </div>
        </Card>
      )}

      {step === 1 && client && (
        <Card
          title={`Equipos de ${client.name}`}
          actions={
            can('devices.create') && (
              <Button size="sm" variant="primary" icon={<Plus className="size-4" />} onClick={() => setNewDevice(true)}>
                Registrar equipo nuevo
              </Button>
            )
          }
        >
          {devices.data?.items.length ? (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {devices.data.items.map((d) => (
                <button
                  key={d.id}
                  onClick={() => setDeviceId(d.id)}
                  className={clsx('flex items-start gap-3 rounded-lg border p-3 text-left', deviceId === d.id ? 'border-action-500 bg-action-50 ring-2 ring-action-100' : 'border-slate-200 hover:border-action-200')}
                >
                  <Monitor className="mt-0.5 size-5 shrink-0 text-slate-400" />
                  <div className="min-w-0">
                    <p className="font-medium">
                      {d.brand} {d.model}
                    </p>
                    <p className="text-xs text-slate-500">{d.category.name}</p>
                    <p className="text-xs text-slate-500">{d.serialNumber ? `S/N ${d.serialNumber}` : 'Sin nº de serie'}</p>
                    <p className="mt-1 text-xs text-slate-400">{d._count.tickets} intervención(es) anteriores</p>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-sm text-slate-500">{devices.isLoading ? 'Cargando…' : 'El cliente no tiene equipos registrados. Registre el equipo que entrega.'}</p>
          )}
          {openTicket && (
            <Alert tone="orange" className="mt-3" title="Este equipo ya tiene una reparación abierta">
              <Link to={`/tickets/${openTicket.id}`} className="underline">
                {openTicket.number}
              </Link>{' '}
              — compruebe que no se trata de la misma incidencia.
            </Alert>
          )}
          {activeWarranty && (
            <Alert tone="green" className="mt-3" title={`Equipo en garantía hasta el ${fmtDate(activeWarranty.endDate)}`}>
              Garantía de la reparación {activeWarranty.ticket.number}.
            </Alert>
          )}
        </Card>
      )}

      {step === 2 && (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title="Incidencia" className="lg:col-span-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <Select label="Tipo de incidencia" options={options(INCIDENT).filter((o) => o.value !== 'GARANTIA')} {...b('incidentType')} />
              <Select label="Prioridad" options={options(PRIORITY)} {...b('priority')} />
              <Textarea wrapperClassName="sm:col-span-2" label="Avería que describe el cliente" required rows={4} {...b('problemDescription')} error={err.problemDescription} autoFocus />
              <Textarea wrapperClassName="sm:col-span-2" label="Diagnóstico inicial (recepción)" rows={2} {...b('initialDiagnosis')} />
              <Textarea label="Accesorios entregados" rows={2} {...b('accessoriesReceived')} placeholder="Cargador, funda, tarjeta SD…" />
              <Textarea label="Estado de conservación" rows={2} {...b('conservationState')} placeholder="Golpes, arañazos, pantalla rota…" />
              {activeWarranty && <Checkbox className="sm:col-span-2" label={`Reclamación en garantía (reparación ${activeWarranty.ticket.number})`} checked={f.values.useWarranty} onChange={(e) => f.set('useWarranty', e.target.checked)} />}
            </div>
          </Card>
          <div className="space-y-4">
            <Card title={<span className="inline-flex items-center gap-1.5"><Lock className="size-4 text-orange-500" /> Código de acceso al equipo</span>}>
              <p className="mb-3 text-xs text-slate-500">Dato especialmente protegido: se guarda cifrado, solo lo ve el técnico asignado (cada consulta queda registrada) y se elimina automáticamente tras la entrega.</p>
              <div className="grid grid-cols-2 gap-2">
                <Select options={options(ACCESS_CODE_TYPE)} {...b('accessCodeType')} aria-label="Tipo de código" />
                <div className="relative">
                  <input className="input pr-9" type={showCode ? 'text' : 'password'} autoComplete="off" placeholder="Código" {...b('accessCode')} aria-label="Código de acceso" />
                  <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-400" onClick={() => setShowCode((s) => !s)} aria-label="Mostrar u ocultar código">
                    <KeyRound className="size-4" />
                  </button>
                </div>
              </div>
              <Checkbox className="mt-3" label="El cliente solicita copia de seguridad de datos" checked={f.values.dataBackupRequested} onChange={(e) => f.set('dataBackupRequested', e.target.checked)} />
            </Card>
            <Card title="Planificación">
              <div className="space-y-3">
                <Input label="Fecha estimada" type="date" {...b('estimatedDate')} hint={`Si se deja vacía: ${defaultDays} días.`} />
                <Input label="Importe autorizado sin presupuesto (€)" type="number" min={0} step="0.01" {...b('authorizedAmount')} hint="Reparaciones por debajo de este importe no requieren aprobación." />
                {can('tickets.assign') && <Select label="Asignar a técnico" placeholder="Sin asignar (cola de diagnóstico)" options={toOptions(techs.data)} {...b('assignedTechId')} />}
                {(depts.data?.length ?? 0) > 0 && <Select label="Departamento" placeholder="—" options={toOptions(depts.data)} {...b('departmentId')} />}
              </div>
            </Card>
          </div>
          <Card title="Observaciones" className="lg:col-span-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Textarea label="Notas internas (solo personal)" rows={2} {...b('internalNotes')} />
              <Textarea label="Observaciones visibles para el cliente" rows={2} {...b('publicNotes')} />
            </div>
          </Card>
        </div>
      )}

      {step === 3 && client && selectedDevice && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Resumen">
            <DefinitionList
              items={[
                ['Cliente', `${client.name} (${client.code})`],
                ['Equipo', `${selectedDevice.category.name} · ${selectedDevice.brand} ${selectedDevice.model}`],
                ['Nº de serie', selectedDevice.serialNumber],
                ['Tipo de incidencia', f.values.useWarranty ? 'Garantía' : INCIDENT[f.values.incidentType]],
                ['Prioridad', <Badge key="p">{PRIORITY[f.values.priority as keyof typeof PRIORITY]}</Badge>],
                ['Accesorios', f.values.accessoriesReceived],
                ['Código de acceso', f.values.accessCode ? `${ACCESS_CODE_TYPE[f.values.accessCodeType]} (se guardará cifrado)` : 'No facilitado'],
                ['Importe autorizado', f.values.authorizedAmount ? fmtMoney(f.values.authorizedAmount) : 'Requiere presupuesto'],
              ]}
            />
            <div className="mt-4 border-t border-slate-100 pt-3">
              <p className="text-xs text-slate-500">Avería declarada</p>
              <p className="whitespace-pre-line">{f.values.problemDescription}</p>
            </div>
          </Card>
          <Card title="Firma de conformidad del cliente">
            <p className="mb-2 text-xs text-slate-500">El cliente firma aceptando las condiciones de depósito que figuran en el resguardo. Opcional: también puede firmar el resguardo impreso.</p>
            <SignaturePad onChange={setSignature} />
            <Checkbox className="mt-3" label="Enviar al cliente el aviso de apertura con el enlace de seguimiento" checked={f.values.notifyClient} onChange={(e) => f.set('notifyClient', e.target.checked)} />
          </Card>
        </div>
      )}

      <div className="mt-5 flex justify-between">
        <Button onClick={() => (step === 0 ? navigate('/tickets') : setStep(step - 1))}>{step === 0 ? 'Cancelar' : 'Anterior'}</Button>
        {step < 3 ? (
          <Button variant="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>
            Siguiente
          </Button>
        ) : (
          <Button variant="success" loading={create.isPending} onClick={() => create.mutate()} icon={<Check className="size-4" />}>
            Registrar reparación
          </Button>
        )}
      </div>

      <ClientFormModal
        open={newClient}
        onClose={() => setNewClient(false)}
        onSaved={(c) => {
          setClient(c);
          setDeviceId(null);
          setStep(1);
        }}
      />
      {client && (
        <DeviceFormModal
          open={newDevice}
          onClose={() => setNewDevice(false)}
          clientId={client.id}
          onSaved={(d) => {
            setDeviceId(d.id);
            devices.refetch();
          }}
        />
      )}
    </>
  );
}
