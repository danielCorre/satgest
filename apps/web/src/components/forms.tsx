import { useQuery } from '@tanstack/react-query';
import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, type Paged } from '@/lib/api';
import { toInputDate } from '@/lib/format';
import { clean, useAction, useForm } from '@/lib/hooks';
import { toOptions, useCategories } from '@/lib/queries';
import { Alert, Button, Checkbox, Input, Modal, Select, Spinner, Textarea } from './ui';

// ───────────────────────── Cliente ─────────────────────────

export interface Client {
  id: string;
  code: string;
  name: string;
  email: string | null;
  center: string | null;
  notes: string | null;
  active: boolean;
  anonymizedAt: string | null;
  createdAt: string;
}

const emptyClient = { name: '', email: '', center: '', notes: '', active: true };

/** Centros o departamentos ya usados, para proponerlos al escribir. */
function useCenters(enabled: boolean) {
  return useQuery({ queryKey: ['clients', 'centers'], queryFn: () => api.get<string[]>('/clients/centers'), enabled, staleTime: 60_000 });
}

export function ClientFormModal({ open, onClose, client, onSaved }: { open: boolean; onClose: () => void; client?: Client | null; onSaved?: (c: Client) => void }) {
  const initial = client
    ? { name: client.name, email: client.email ?? '', center: client.center ?? '', notes: client.notes ?? '', active: client.active }
    : emptyClient;
  const f = useForm<typeof emptyClient>(initial);
  useEffect(() => {
    if (open) f.setValues(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, client?.id]);
  const centers = useCenters(open);

  const save = useAction(
    async () => {
      const { active, ...rest } = f.values;
      const payload = clean({ ...rest, ...(client ? { active } : {}) });
      return client ? api.patch<Client>(`/clients/${client.id}`, payload) : api.post<Client>('/clients', payload);
    },
    {
      success: client ? 'Cliente actualizado' : 'Cliente creado',
      invalidate: [['clients'], ['client']],
      onSuccess: (c) => {
        onSaved?.(c);
        onClose();
      },
    },
  );
  const err = save.fieldErrors;
  const b = f.bind;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={client ? `Editar cliente ${client.code}` : 'Nuevo cliente'}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {client ? 'Guardar cambios' : 'Crear cliente'}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Input label="Nombre y apellidos" required {...b('name')} error={err.name} autoFocus />
        <Input label="Correo electrónico" type="email" {...b('email')} error={err.email} hint="Para enviarle los avisos de su reparación." />
        <Input label="Centro o departamento" list="client-centers" {...b('center')} error={err.center} />
        <datalist id="client-centers">
          {centers.data?.map((c) => <option key={c} value={c} />)}
        </datalist>
        <Textarea label="Observaciones internas" rows={2} {...b('notes')} />
        {client && <Checkbox label="Cliente activo" checked={!!f.values.active} onChange={(e) => f.set('active', e.target.checked)} />}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

/** Selector de cliente con búsqueda por nombre, correo o centro. */
export function ClientPicker({ value, onChange, onCreate }: { value: Pick<Client, 'id' | 'name' | 'code'> | null; onChange: (c: Client | null) => void; onCreate?: () => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [debounced, setDebounced] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const res = useQuery({
    queryKey: ['clients', 'picker', debounced],
    queryFn: () => api.get<Paged<Client>>('/clients', { q: debounced, pageSize: 8, active: 'true' }),
    enabled: open && debounced.length >= 2,
  });

  if (value)
    return (
      <div className="flex items-center justify-between rounded-md border border-action-200 bg-action-50 px-3 py-2">
        <span>
          <span className="font-medium">{value.name}</span> <span className="text-xs text-slate-500">{value.code}</span>
        </span>
        <button type="button" className="text-slate-400 hover:text-slate-700" onClick={() => onChange(null)} aria-label="Quitar cliente">
          <X className="size-4" />
        </button>
      </div>
    );

  return (
    <div className="relative" ref={ref}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" />
      <input
        className="input pl-8"
        placeholder="Buscar cliente por nombre, correo o centro…"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && q.length >= 2 && (
        <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-md border border-slate-200 bg-white shadow-lg">
          {res.isLoading ? (
            <div className="flex items-center gap-2 p-3 text-slate-500">
              <Spinner className="size-4" /> Buscando…
            </div>
          ) : (
            <>
              {res.data?.items.map((c) => (
                <button
                  type="button"
                  key={c.id}
                  className="block w-full px-3 py-2 text-left hover:bg-action-50"
                  onClick={() => {
                    onChange(c);
                    setQ('');
                    setOpen(false);
                  }}
                >
                  <span className="font-medium">{c.name}</span> <span className="text-xs text-slate-500">{c.code}</span>
                  <span className="block text-xs text-slate-500">{[c.center, c.email].filter(Boolean).join(' · ')}</span>
                </button>
              ))}
              {!res.data?.items.length && <p className="p-3 text-sm text-slate-500">No se encontraron clientes.</p>}
            </>
          )}
          {onCreate && (
            <button type="button" className="block w-full border-t border-slate-100 bg-slate-50 px-3 py-2 text-left text-sm font-medium text-action-700 hover:bg-action-50" onClick={onCreate}>
              + Crear cliente nuevo
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── Equipo ─────────────────────────

export interface Device {
  id: string;
  clientId: string;
  categoryId: string;
  brand: string;
  model: string;
  serialNumber: string | null;
  inventoryNumber: string | null;
  purchaseDate: string | null;
  physicalCondition: string | null;
  accessories: string | null;
  description: string | null;
  notes: string | null;
  active: boolean;
  category: { id: string; name: string };
  createdAt: string;
}

const emptyDevice = {
  categoryId: '',
  brand: '',
  model: '',
  serialNumber: '',
  inventoryNumber: '',
  purchaseDate: '',
  physicalCondition: '',
  accessories: '',
  description: '',
  notes: '',
  notifyClient: false,
};

interface LookupResult {
  id: string;
  brand: string;
  model: string;
  client: { id: string; name: string; code: string };
}

export function DeviceFormModal({ open, onClose, clientId, device, onSaved }: { open: boolean; onClose: () => void; clientId: string; device?: Device | null; onSaved?: (d: Device) => void }) {
  const cats = useCategories();
  const initial = device
    ? { ...emptyDevice, ...Object.fromEntries(Object.entries(device).map(([k, v]) => [k, v ?? ''])), purchaseDate: toInputDate(device.purchaseDate), notifyClient: false }
    : emptyDevice;
  const f = useForm<typeof emptyDevice>(initial as typeof emptyDevice);
  useEffect(() => {
    if (open) f.setValues(initial as typeof emptyDevice);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, device?.id]);

  const serial = f.values.serialNumber.trim();
  const lookup = useQuery({
    queryKey: ['device-lookup', serial],
    queryFn: () => api.get<LookupResult[]>('/devices/lookup', { serial }),
    enabled: open && !device && serial.length >= 3,
  });
  const existing = lookup.data?.filter((d) => d.id !== device?.id) ?? [];

  const save = useAction(
    async () => {
      const { notifyClient, ...rest } = f.values;
      const payload = clean({ ...rest, clientId });
      return device ? api.patch<Device>(`/devices/${device.id}`, payload) : api.post<Device>('/devices', { ...payload, notifyClient });
    },
    {
      success: device ? 'Equipo actualizado' : 'Equipo registrado',
      invalidate: [['devices'], ['client'], ['device']],
      onSuccess: (d) => {
        onSaved?.(d);
        onClose();
      },
    },
  );
  const err = save.fieldErrors;
  const b = f.bind;

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={device ? 'Editar equipo' : 'Registrar equipo'}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {device ? 'Guardar cambios' : 'Registrar equipo'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-6">
        <Select wrapperClassName="sm:col-span-2" label="Tipo de equipo" required placeholder="Seleccione…" options={toOptions(cats.data)} {...b('categoryId')} error={err.categoryId} />
        <Input wrapperClassName="sm:col-span-2" label="Marca" required {...b('brand')} error={err.brand} />
        <Input wrapperClassName="sm:col-span-2" label="Modelo" required {...b('model')} error={err.model} />
        <Input wrapperClassName="sm:col-span-2" label="Número de serie" {...b('serialNumber')} />
        <Input wrapperClassName="sm:col-span-2" label="Nº de inventario" {...b('inventoryNumber')} />
        <Input wrapperClassName="sm:col-span-2" label="Fecha de compra" type="date" {...b('purchaseDate')} />
        {existing.length > 0 && (
          <Alert tone="orange" className="sm:col-span-6" title="Ya existe un equipo con ese número de serie">
            {existing.map((d) => (
              <p key={d.id}>
                {d.brand} {d.model} · cliente {d.client.name} ({d.client.code})
              </p>
            ))}
          </Alert>
        )}
        <Textarea wrapperClassName="sm:col-span-3" label="Estado físico" rows={2} placeholder="Golpes, arañazos, piezas que faltan…" {...b('physicalCondition')} />
        <Textarea wrapperClassName="sm:col-span-3" label="Accesorios habituales" rows={2} placeholder="Cargador, funda, mando…" {...b('accessories')} />
        <Textarea wrapperClassName="sm:col-span-6" label="Descripción / configuración" rows={2} {...b('description')} />
        <Textarea wrapperClassName="sm:col-span-6" label="Notas internas" rows={2} {...b('notes')} />
        {!device && <Checkbox className="sm:col-span-6" label="Enviar aviso al cliente de que el equipo ha quedado registrado" checked={f.values.notifyClient} onChange={(e) => f.set('notifyClient', e.target.checked)} />}
      </div>
    </Modal>
  );
}
