import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { CircleCheck, CircleX, ImageUp, Pencil, Plus, Save, Send, Trash } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useConfirm, useToast } from '@/components/feedback';
import { Alert, Badge, Button, Card, Checkbox, DataTable, ErrorState, Input, Loading, Modal, PageHeader, Tabs, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useUrlFilters } from '@/lib/hooks';
import { MESSAGE_CHANNEL } from '@/lib/labels';
import { useBranches, useCategories, useDepartments, useSettings, useTaxRates, type Branch, type Category, type Department, type TaxRate } from '@/lib/queries';

type Tab = 'empresa' | 'taller' | 'facturacion' | 'categorias' | 'organizacion' | 'notificaciones' | 'integraciones';

export function SettingsPage() {
  const { can } = useAuth();
  const manage = can('settings.manage');
  const { filters, setFilter } = useUrlFilters({ tab: manage ? 'empresa' : 'notificaciones' });
  const tab = filters.tab as Tab;
  return (
    <>
      <PageHeader title="Configuración" subtitle="Datos de la empresa, documentos, facturación, catálogos y comunicaciones" />
      <Tabs<Tab>
        value={tab}
        onChange={(v) => setFilter({ tab: v })}
        tabs={[
          { value: 'empresa', label: 'Empresa', hidden: !manage },
          { value: 'taller', label: 'Taller y documentos', hidden: !manage },
          { value: 'facturacion', label: 'Facturación e IVA', hidden: !manage },
          { value: 'categorias', label: 'Tipos de equipo', hidden: !manage },
          { value: 'organizacion', label: 'Sucursales y departamentos', hidden: !manage },
          { value: 'notificaciones', label: 'Notificaciones', hidden: !can('templates.manage') && !manage },
          { value: 'integraciones', label: 'Integraciones', hidden: !manage },
        ]}
      />
      {tab === 'empresa' && <CompanyTab />}
      {tab === 'taller' && (
        <SettingsForm
          title="Taller, plazos y textos legales"
          fields={[
            { key: 'defaultRepairDays', label: 'Plazo de reparación estimado (días)', kind: 'num' },
            { key: 'warrantyDays', label: 'Garantía de reparación (días)', kind: 'num', hint: 'Mínimo legal en España: 3 meses (90 días) para reparaciones' },
            { key: 'hourlyRate', label: 'Precio hora de mano de obra (€, sin IVA)', kind: 'num' },
            { key: 'accessCodeRetentionDays', label: 'Conservar códigos de acceso tras entrega (días)', kind: 'num', hint: 'Pasado este plazo se eliminan automáticamente. 0 = al entregar.' },
            { key: 'labelWidthMm', label: 'Ancho de etiqueta (mm)', kind: 'num' },
            { key: 'labelHeightMm', label: 'Alto de etiqueta (mm)', kind: 'num' },
            { key: 'requireQualityControl', label: 'Exigir control de calidad antes de avisar al cliente', kind: 'bool', span: 3 },
            { key: 'receptionConditions', label: 'Condiciones del resguardo de depósito', kind: 'long', span: 3 },
            { key: 'quoteConditions', label: 'Condiciones generales de presupuestos', kind: 'long', span: 3 },
            { key: 'deliveryConditions', label: 'Condiciones del documento de entrega', kind: 'long', span: 3 },
            { key: 'privacyNotice', label: 'Información básica de protección de datos (RGPD)', kind: 'long', span: 3, hint: 'Se muestra al cliente al activar su acceso y en los documentos.' },
          ]}
        />
      )}
      {tab === 'facturacion' && (
        <>
          <SettingsForm
            title="Facturación"
            fields={[
              { key: 'defaultTaxRate', label: 'IVA por defecto (%)', kind: 'num' },
              { key: 'paymentTermsDays', label: 'Vencimiento por defecto (días)', kind: 'num' },
              { key: 'quoteValidityDays', label: 'Validez de presupuestos (días)', kind: 'num' },
              { key: 'invoiceSeries', label: 'Serie de facturas', kind: 'req', hint: 'Ej.: F → F2026-00001' },
              { key: 'simplifiedSeries', label: 'Serie de simplificadas', kind: 'req' },
              { key: 'rectificativeSeries', label: 'Serie de rectificativas', kind: 'req' },
              { key: 'iban', label: 'IBAN para transferencias', kind: 'text', hint: 'Se imprime en las facturas' },
              { key: 'invoiceFooter', label: 'Pie de factura', kind: 'text', span: 2, hint: 'Ej.: inscripción en el Registro Mercantil' },
              { key: 'verifactuEnabled', label: 'Sistema VeriFactu activado (registro y envío de facturas a la AEAT)', kind: 'bool', span: 3 },
            ]}
            note="Las series no deben cambiarse con facturas ya emitidas en el ejercicio. La numeración es correlativa por serie y año."
          />
          <TaxRatesCard />
        </>
      )}
      {tab === 'categorias' && <CategoriesCard />}
      {tab === 'organizacion' && (
        <div className="grid gap-4 xl:grid-cols-2">
          <BranchesCard />
          <DepartmentsCard />
        </div>
      )}
      {tab === 'notificaciones' && (
        <>
          {manage && (
            <SettingsForm
              title="Canales de aviso al cliente"
              fields={[
                { key: 'notifyByEmail', label: 'Enviar avisos por correo electrónico', kind: 'bool', span: 3 },
                { key: 'notifyByWhatsapp', label: 'Enviar avisos por WhatsApp Business (requiere configurar la API)', kind: 'bool', span: 3 },
              ]}
              note="Cada cliente puede además elegir su canal preferido y desactivar los avisos desde su ficha o su portal."
            />
          )}
          {can('templates.manage') && <TemplatesCard />}
        </>
      )}
      {tab === 'integraciones' && <IntegrationsTab />}
    </>
  );
}

// ───────────────────────── Formulario genérico de ajustes ─────────────────────────

type FieldKind = 'text' | 'req' | 'long' | 'num' | 'bool';
interface FieldDef {
  key: string;
  label: string;
  kind: FieldKind;
  hint?: string;
  span?: 1 | 2 | 3;
}

export function SettingsForm({ title, fields, note }: { title: string; fields: FieldDef[]; note?: string }) {
  const settings = useSettings();
  const [v, setV] = useState<Record<string, string | boolean>>({});
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!settings.data) return;
    const s = settings.data as Record<string, unknown>;
    setV(Object.fromEntries(fields.map((f) => [f.key, f.kind === 'bool' ? Boolean(s[f.key]) : s[f.key] == null ? '' : String(s[f.key])])));
    setDirty(false);
  }, [settings.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = useAction(
    () =>
      api.patch(
        '/settings/company',
        Object.fromEntries(
          fields.map((f) => {
            const x = v[f.key];
            if (f.kind === 'bool') return [f.key, Boolean(x)];
            if (f.kind === 'num') return [f.key, Number(String(x).replace(',', '.'))];
            if (f.kind === 'text') return [f.key, String(x ?? '').trim() || null];
            return [f.key, String(x ?? '')];
          }),
        ),
      ),
    { success: 'Configuración guardada', invalidate: [['settings-company'], ['public-company']], onSuccess: () => setDirty(false) },
  );
  if (settings.isLoading) return <Loading />;
  if (settings.isError) return <ErrorState error={settings.error} retry={settings.refetch} />;
  const set = (k: string, val: string | boolean) => {
    setV((x) => ({ ...x, [k]: val }));
    setDirty(true);
  };
  return (
    <Card
      title={title}
      className="mb-4"
      actions={
        <Button variant="primary" size="sm" icon={<Save className="size-4" />} disabled={!dirty} loading={save.isPending} onClick={() => save.mutate()}>
          Guardar
        </Button>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        {fields.map((f) => {
          const span = f.span === 3 ? 'sm:col-span-3' : f.span === 2 ? 'sm:col-span-2' : '';
          const err = save.fieldErrors[f.key];
          if (f.kind === 'bool') return <Checkbox key={f.key} className={span} label={f.label} checked={Boolean(v[f.key])} onChange={(e) => set(f.key, e.target.checked)} />;
          if (f.kind === 'long') return <Textarea key={f.key} wrapperClassName={span} label={f.label} hint={f.hint} rows={4} value={String(v[f.key] ?? '')} onChange={(e) => set(f.key, e.target.value)} error={err} />;
          return (
            <Input
              key={f.key}
              wrapperClassName={span}
              label={f.label}
              hint={f.hint}
              required={f.kind === 'req'}
              inputMode={f.kind === 'num' ? 'decimal' : undefined}
              value={String(v[f.key] ?? '')}
              onChange={(e) => set(f.key, e.target.value)}
              error={err}
            />
          );
        })}
      </div>
      {note && <p className="mt-3 text-xs text-slate-500">{note}</p>}
    </Card>
  );
}

// ───────────────────────── Empresa y logotipo ─────────────────────────

function CompanyTab() {
  const settings = useSettings();
  const qc = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const logoId = settings.data?.logoFileId;
  const upload = async (file: File) => {
    setUploading(true);
    try {
      await api.upload('/settings/company/logo', [file], {}, 'file');
      await Promise.all([qc.invalidateQueries({ queryKey: ['settings-company'] }), qc.invalidateQueries({ queryKey: ['public-company'] })]);
      toast.success('Logotipo actualizado');
    } catch (e) {
      toast.error(e);
    } finally {
      setUploading(false);
    }
  };
  const removeLogo = useAction(() => api.del('/settings/company/logo'), { success: 'Logotipo eliminado', invalidate: [['settings-company'], ['public-company']] });
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_320px]">
      <SettingsForm
        title="Datos fiscales y de contacto"
        fields={[
          { key: 'name', label: 'Nombre comercial', kind: 'req' },
          { key: 'legalName', label: 'Razón social', kind: 'req' },
          { key: 'taxId', label: 'NIF/CIF', kind: 'req' },
          { key: 'address', label: 'Dirección', kind: 'text', span: 2 },
          { key: 'postalCode', label: 'Código postal', kind: 'text' },
          { key: 'city', label: 'Localidad', kind: 'text' },
          { key: 'province', label: 'Provincia', kind: 'text' },
          { key: 'country', label: 'País', kind: 'req' },
          { key: 'phone', label: 'Teléfono', kind: 'text' },
          { key: 'email', label: 'Correo electrónico', kind: 'text' },
          { key: 'website', label: 'Web', kind: 'text' },
        ]}
        note="Estos datos aparecen en resguardos, presupuestos, facturas, correos y en la consulta pública de reparaciones."
      />
      <Card title="Logotipo">
        <div className="flex h-32 items-center justify-center rounded-md border border-dashed border-slate-300 bg-slate-50">
          {logoId ? <img src={`/api/public/logo?v=${logoId}`} alt="Logotipo de la empresa" className="max-h-28 max-w-full object-contain" /> : <span className="text-sm text-slate-400">Sin logotipo</span>}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = '';
          }}
        />
        <div className="mt-3 flex gap-2">
          <Button size="sm" icon={<ImageUp className="size-4" />} loading={uploading} onClick={() => fileRef.current?.click()}>
            {logoId ? 'Cambiar' : 'Subir logotipo'}
          </Button>
          {logoId && (
            <Button
              size="sm"
              variant="ghost"
              className="text-red-600"
              onClick={async () => {
                const r = await confirm({ title: 'Eliminar logotipo', message: 'Los documentos se generarán sin logotipo.', confirmLabel: 'Eliminar', danger: true });
                if (r.confirmed) removeLogo.mutate();
              }}
            >
              Eliminar
            </Button>
          )}
        </div>
        <p className="mt-2 text-xs text-slate-500">PNG o JPG con fondo blanco o transparente. Se imprime en todos los documentos PDF.</p>
      </Card>
    </div>
  );
}

// ───────────────────────── Tipos de IVA ─────────────────────────

function TaxRatesCard() {
  const rates = useTaxRates();
  const [editing, setEditing] = useState<TaxRate | 'new' | null>(null);
  return (
    <Card
      title="Tipos de IVA"
      bodyClassName="p-0"
      actions={
        <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
          Añadir
        </Button>
      }
    >
      <DataTable
        rows={rates.data}
        loading={rates.isLoading}
        rowKey={(r) => r.id}
        onRowClick={setEditing}
        columns={[
          { header: 'Nombre', cell: (r) => r.name },
          { header: 'Tipo', align: 'right', cell: (r) => `${r.rate} %` },
          { header: '', cell: (r) => <span className="flex gap-1">{r.isDefault && <Badge tone="blue">Por defecto</Badge>}{!r.active && <Badge>Inactivo</Badge>}</span> },
        ]}
      />
      {editing && (
        <SimpleEntityModal
          title={editing === 'new' ? 'Nuevo tipo de IVA' : `Editar ${editing.name}`}
          path="/settings/tax-rates"
          id={editing === 'new' ? null : editing.id}
          invalidate={['tax-rates']}
          initial={editing === 'new' ? { name: '', rate: '', isDefault: false, active: true } : { name: editing.name, rate: String(editing.rate), isDefault: editing.isDefault, active: editing.active }}
          fields={[
            { key: 'name', label: 'Nombre', kind: 'req' },
            { key: 'rate', label: 'Porcentaje', kind: 'num' },
            { key: 'isDefault', label: 'Tipo por defecto', kind: 'bool' },
            { key: 'active', label: 'Activo', kind: 'bool' },
          ]}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

// ───────────────────────── Categorías de equipos ─────────────────────────

function CategoriesCard() {
  const cats = useCategories();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<(Category & { _count?: { devices: number } }) | 'new' | null>(null);
  const remove = useAction((id: string) => api.del(`/settings/device-categories/${id}`), { success: 'Tipo de equipo eliminado', invalidate: [['device-categories']] });
  return (
    <Card
      title="Tipos de equipo"
      bodyClassName="p-0"
      actions={
        <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
          Añadir
        </Button>
      }
    >
      <DataTable
        rows={cats.data as (Category & { _count?: { devices: number } })[] | undefined}
        loading={cats.isLoading}
        rowKey={(c) => c.id}
        columns={[
          { header: 'Orden', cell: (c) => c.sortOrder },
          { header: 'Nombre', cell: (c) => <>{c.name}{!c.active && <Badge className="ml-2">Inactivo</Badge>}</> },
          { header: 'Equipos', align: 'right', cell: (c) => c._count?.devices ?? 0 },
          {
            header: '',
            align: 'right',
            cell: (c) => (
              <span className="flex justify-end gap-1">
                <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(c)}>
                  Editar
                </Button>
                {!c._count?.devices && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={<Trash className="size-3.5" />}
                    onClick={async () => {
                      const r = await confirm({ title: 'Eliminar tipo de equipo', message: `Se eliminará «${c.name}».`, confirmLabel: 'Eliminar', danger: true });
                      if (r.confirmed) remove.mutate(c.id);
                    }}
                  >
                    Eliminar
                  </Button>
                )}
              </span>
            ),
          },
        ]}
      />
      {editing && (
        <SimpleEntityModal
          title={editing === 'new' ? 'Nuevo tipo de equipo' : `Editar ${editing.name}`}
          path="/settings/device-categories"
          id={editing === 'new' ? null : editing.id}
          invalidate={['device-categories']}
          initial={editing === 'new' ? { name: '', sortOrder: '0', active: true } : { name: editing.name, sortOrder: String(editing.sortOrder), active: editing.active }}
          fields={[
            { key: 'name', label: 'Nombre', kind: 'req' },
            { key: 'sortOrder', label: 'Orden en listas', kind: 'num' },
            { key: 'active', label: 'Activo', kind: 'bool' },
          ]}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

// ───────────────────────── Sucursales y departamentos ─────────────────────────

function BranchesCard() {
  const branches = useBranches();
  const [editing, setEditing] = useState<Branch | 'new' | null>(null);
  return (
    <Card
      title="Sucursales"
      bodyClassName="p-0"
      actions={
        <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
          Añadir
        </Button>
      }
    >
      <DataTable
        rows={branches.data}
        loading={branches.isLoading}
        rowKey={(b) => b.id}
        onRowClick={setEditing}
        columns={[
          { header: 'Código', cell: (b) => <span className="font-mono text-xs">{b.code}</span> },
          { header: 'Nombre', cell: (b) => <>{b.name}{!b.active && <Badge className="ml-2">Inactiva</Badge>}<span className="block text-xs text-slate-500">{[b.address, b.city].filter(Boolean).join(', ')}</span></> },
          { header: 'Usuarios', align: 'right', cell: (b) => b._count?.users ?? 0 },
          { header: 'Reparaciones', align: 'right', cell: (b) => b._count?.tickets ?? 0 },
        ]}
      />
      {editing && (
        <SimpleEntityModal
          title={editing === 'new' ? 'Nueva sucursal' : `Editar ${editing.name}`}
          path="/settings/branches"
          id={editing === 'new' ? null : editing.id}
          invalidate={['branches']}
          initial={
            editing === 'new'
              ? { code: '', name: '', address: '', city: '', phone: '', email: '', active: true }
              : { code: editing.code, name: editing.name, address: editing.address ?? '', city: editing.city ?? '', phone: editing.phone ?? '', email: editing.email ?? '', active: editing.active }
          }
          fields={[
            { key: 'code', label: 'Código', kind: 'req' },
            { key: 'name', label: 'Nombre', kind: 'req' },
            { key: 'address', label: 'Dirección', kind: 'text' },
            { key: 'city', label: 'Localidad', kind: 'text' },
            { key: 'phone', label: 'Teléfono', kind: 'text' },
            { key: 'email', label: 'Correo', kind: 'text' },
            { key: 'active', label: 'Activa', kind: 'bool' },
          ]}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

function DepartmentsCard() {
  const deps = useDepartments();
  const [editing, setEditing] = useState<Department | 'new' | null>(null);
  return (
    <Card
      title="Departamentos"
      bodyClassName="p-0"
      actions={
        <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
          Añadir
        </Button>
      }
    >
      <DataTable
        rows={deps.data}
        loading={deps.isLoading}
        rowKey={(d) => d.id}
        onRowClick={setEditing}
        empty={<p className="p-4 text-center text-sm text-slate-500">Sin departamentos. Úselos para separar áreas (informática, electrónica, empresas…).</p>}
        columns={[
          { header: 'Nombre', cell: (d) => <>{d.name}{!d.active && <Badge className="ml-2">Inactivo</Badge>}<span className="block text-xs text-slate-500">{d.description}</span></> },
          { header: 'Usuarios', align: 'right', cell: (d) => d._count?.users ?? 0 },
          { header: 'Reparaciones', align: 'right', cell: (d) => d._count?.tickets ?? 0 },
        ]}
      />
      {editing && (
        <SimpleEntityModal
          title={editing === 'new' ? 'Nuevo departamento' : `Editar ${editing.name}`}
          path="/settings/departments"
          id={editing === 'new' ? null : editing.id}
          invalidate={['departments']}
          initial={editing === 'new' ? { name: '', description: '', active: true } : { name: editing.name, description: editing.description ?? '', active: editing.active }}
          fields={[
            { key: 'name', label: 'Nombre', kind: 'req' },
            { key: 'description', label: 'Descripción', kind: 'text' },
            { key: 'active', label: 'Activo', kind: 'bool' },
          ]}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

/** Alta/edición de catálogos sencillos (POST para crear, PATCH para editar). */
function SimpleEntityModal({
  title,
  path,
  id,
  initial,
  fields,
  invalidate,
  onClose,
}: {
  title: string;
  path: string;
  id: string | null;
  initial: Record<string, string | boolean>;
  fields: { key: string; label: string; kind: 'req' | 'text' | 'num' | 'bool' }[];
  invalidate: string[];
  onClose: () => void;
}) {
  const [v, setV] = useState(initial);
  const payload = () =>
    Object.fromEntries(
      fields.map((f) => {
        const x = v[f.key];
        if (f.kind === 'bool') return [f.key, Boolean(x)];
        if (f.kind === 'num') return [f.key, Number(String(x).replace(',', '.'))];
        if (f.kind === 'text') return [f.key, String(x).trim() || null];
        return [f.key, String(x)];
      }),
    );
  const save = useAction(() => (id ? api.patch(`${path}/${id}`, payload()) : api.post(path, payload())), { success: 'Guardado', invalidate: [invalidate], onSuccess: onClose });
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={title}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        {fields.map((f) =>
          f.kind === 'bool' ? (
            <Checkbox key={f.key} label={f.label} checked={Boolean(v[f.key])} onChange={(e) => setV({ ...v, [f.key]: e.target.checked })} />
          ) : (
            <Input key={f.key} label={f.label} required={f.kind === 'req'} inputMode={f.kind === 'num' ? 'decimal' : undefined} value={String(v[f.key] ?? '')} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} error={save.fieldErrors[f.key]} />
          ),
        )}
      </div>
    </Modal>
  );
}

// ───────────────────────── Plantillas ─────────────────────────

interface Template {
  id: string;
  event: string;
  eventLabel: string;
  channel: 'EMAIL' | 'WHATSAPP';
  subject: string | null;
  body: string;
  whatsappTemplateName: string | null;
  active: boolean;
  updatedAt: string;
}

function TemplatesCard() {
  const q = useQuery({ queryKey: ['templates'], queryFn: () => api.get<{ items: Template[]; variables: string[] }>('/settings/templates') });
  const [editing, setEditing] = useState<Template | null>(null);
  return (
    <Card title="Plantillas de mensajes" bodyClassName="p-0">
      {q.isError ? (
        <ErrorState error={q.error} retry={q.refetch} />
      ) : (
        <DataTable
          rows={q.data?.items}
          loading={q.isLoading}
          rowKey={(t) => t.id}
          onRowClick={setEditing}
          columns={[
            { header: 'Evento', cell: (t) => <span className="font-medium">{t.eventLabel}</span> },
            { header: 'Canal', cell: (t) => MESSAGE_CHANNEL[t.channel] },
            { header: 'Asunto / contenido', cell: (t) => <span className="line-clamp-1 max-w-md text-xs text-slate-600">{t.subject ?? t.body}</span> },
            { header: 'Estado', cell: (t) => (t.active ? <Badge tone="green">Activa</Badge> : <Badge>Desactivada</Badge>) },
          ]}
        />
      )}
      {editing && q.data && <TemplateModal t={editing} variables={q.data.variables} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function TemplateModal({ t, variables, onClose }: { t: Template; variables: string[]; onClose: () => void }) {
  const [v, setV] = useState({ subject: t.subject ?? '', body: t.body, active: t.active, whatsappTemplateName: t.whatsappTemplateName ?? '' });
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const save = useAction(() => api.patch(`/settings/templates/${t.id}`, { ...v, subject: v.subject || null, whatsappTemplateName: v.whatsappTemplateName || null }), { success: 'Plantilla guardada', invalidate: [['templates']], onSuccess: onClose });
  const confirm = useConfirm();
  const reset = useAction(() => api.post<Template>(`/settings/templates/${t.id}/reset`), {
    success: 'Texto original restaurado',
    invalidate: [['templates']],
    onSuccess: (r) => setV({ ...v, subject: r.subject ?? '', body: r.body }),
  });
  const insert = (name: string) => {
    const el = bodyRef.current;
    const token = `{{${name}}}`;
    if (!el) return setV({ ...v, body: v.body + token });
    const [a, b] = [el.selectionStart, el.selectionEnd];
    setV({ ...v, body: v.body.slice(0, a) + token + v.body.slice(b) });
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(a + token.length, a + token.length);
    });
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title={`${t.eventLabel} · ${MESSAGE_CHANNEL[t.channel]}`}
      footer={
        <>
          <Button
            className="sm:mr-auto"
            loading={reset.isPending}
            onClick={async () => {
              const r = await confirm({ title: 'Restaurar texto original', message: 'Se sustituirán el asunto y el mensaje por los predeterminados. El nombre de plantilla de WhatsApp y el estado activo se mantienen.', confirmLabel: 'Restaurar' });
              if (r.confirmed) reset.mutate();
            }}
          >
            Restaurar texto original
          </Button>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-4 lg:grid-cols-[1fr_220px]">
        <div className="grid content-start gap-3">
          {t.channel === 'EMAIL' && <Input label="Asunto" value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} error={save.fieldErrors.subject} />}
          <Textarea ref={bodyRef} label="Mensaje" rows={12} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} error={save.fieldErrors.body} />
          {t.channel === 'WHATSAPP' && (
            <Input
              label="Nombre de la plantilla aprobada en WhatsApp Business"
              value={v.whatsappTemplateName}
              onChange={(e) => setV({ ...v, whatsappTemplateName: e.target.value })}
              hint="Meta exige plantillas aprobadas para mensajes iniciados por la empresa. La plantilla debe tener dos parámetros: {{1}} nombre del cliente y {{2}} texto de este aviso. Sin plantilla se envía texto libre (solo válido dentro de las 24 h siguientes a un mensaje del cliente)."
            />
          )}
          <Checkbox label="Plantilla activa (si se desactiva, no se envía este aviso por este canal)" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />
        </div>
        <div>
          <p className="label">Variables disponibles</p>
          <div className="flex max-h-80 flex-wrap gap-1 overflow-y-auto">
            {variables.map((name) => (
              <button key={name} type="button" className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] hover:border-action-300 hover:bg-action-50" onClick={() => insert(name)}>
                {`{{${name}}}`}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">Pulse una variable para insertarla en el mensaje. Se sustituye por el dato real al enviar.</p>
          <p className="mt-1 text-xs text-slate-500">
            Texto condicional: <code>{'{{#ticket_numero}}…{{/ticket_numero}}'}</code> solo aparece si la variable tiene valor, y <code>{'{{^ticket_numero}}…{{/ticket_numero}}'}</code> solo si está vacía (por ejemplo, un presupuesto sin reparación asociada).
          </p>
        </div>
      </div>
    </Modal>
  );
}

// ───────────────────────── Integraciones ─────────────────────────

interface Integrations {
  email: { configured: boolean; host: string | null; from: string | null; ok: boolean; error?: string };
  whatsapp: { configured: boolean; phoneNumberId: string | null };
  storage: { driver: string; bucket: string | null };
  verifactu: { environment: string; certificate: boolean };
  backups: { pgDump: boolean; dir: string };
}

function IntegrationsTab() {
  const { user } = useAuth();
  const settings = useSettings();
  const q = useQuery({ queryKey: ['integrations'], queryFn: () => api.get<Integrations>('/settings/integrations') });
  const [to, setTo] = useState(user?.email ?? '');
  const test = useAction(() => api.post('/settings/integrations/test-email', { to }), { success: `Correo de prueba enviado a ${to}` });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <ErrorState error={q.error} retry={q.refetch} />;
  const d = q.data;
  return (
    <>
      <Alert tone="blue" className="mb-4">
        Las credenciales de las integraciones se configuran en el archivo de entorno del servidor (<code>apps/api/.env</code>) y nunca se guardan en la base de datos ni se muestran aquí. Consulte <code>docs/INTEGRACIONES.md</code> para cada servicio.
      </Alert>
      <div className="grid gap-4 lg:grid-cols-2">
        <IntegrationCard
          title="Correo electrónico (SMTP)"
          ok={d.email.configured && d.email.ok}
          status={!d.email.configured ? 'No configurado' : d.email.ok ? 'Conectado' : 'Error de conexión'}
          lines={[
            ['Servidor', d.email.host ?? '—'],
            ['Remitente', d.email.from ?? '—'],
            ...(d.email.error && d.email.configured ? ([['Error', d.email.error]] as [string, string][]) : []),
            ['Variables', 'SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, SMTP_FROM'],
          ]}
        >
          {d.email.configured && (
            <div className="mt-3 flex gap-2">
              <Input className="flex-1" type="email" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Destinatario de prueba" />
              <Button icon={<Send className="size-4" />} loading={test.isPending} onClick={() => test.mutate()}>
                Enviar prueba
              </Button>
            </div>
          )}
        </IntegrationCard>
        <IntegrationCard
          title="WhatsApp Business (Cloud API)"
          ok={d.whatsapp.configured}
          status={d.whatsapp.configured ? 'Configurado' : 'No configurado (opcional)'}
          lines={[
            ['Phone number ID', d.whatsapp.phoneNumberId ?? '—'],
            ['Avisos por WhatsApp', settings.data?.notifyByWhatsapp ? 'Activados' : 'Desactivados'],
            ['Variables', 'WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID'],
          ]}
        />
        <IntegrationCard
          title="VeriFactu (AEAT)"
          ok={!settings.data?.verifactuEnabled || d.verifactu.certificate}
          status={!settings.data?.verifactuEnabled ? 'Desactivado' : d.verifactu.certificate ? 'Certificado configurado' : 'Activado: falta certificado para el envío'}
          lines={[
            ['Entorno', d.verifactu.environment === 'produccion' ? 'Producción' : 'Pruebas (preproducción AEAT)'],
            ['Huella encadenada y QR', 'Se generan siempre al emitir'],
            ['Variables', 'VERIFACTU_ENVIRONMENT, VERIFACTU_CERT_PATH, VERIFACTU_CERT_PASSWORD'],
          ]}
        />
        <IntegrationCard
          title="Almacenamiento de archivos"
          ok
          status={d.storage.driver === 's3' ? 'S3 compatible' : 'Disco local privado'}
          lines={[
            ['Controlador', d.storage.driver],
            ...(d.storage.bucket ? ([['Bucket', d.storage.bucket]] as [string, string][]) : []),
            ['Acceso', 'Solo a través de la API con sesión y permisos'],
          ]}
        />
        <IntegrationCard
          title="Copias de seguridad"
          ok={d.backups.pgDump}
          status={d.backups.pgDump ? 'pg_dump disponible' : 'pg_dump no encontrado: instale el cliente de PostgreSQL'}
          lines={[
            ['Carpeta', d.backups.dir],
            ['Variables', 'BACKUP_DIR, PG_DUMP_PATH'],
          ]}
        />
      </div>
    </>
  );
}

function IntegrationCard({ title, ok, status, lines, children }: { title: string; ok: boolean; status: string; lines: [string, string][]; children?: ReactNode }) {
  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        <span className={clsx('inline-flex items-center gap-1 text-xs font-medium', ok ? 'text-emerald-700' : 'text-orange-700')}>
          {ok ? <CircleCheck className="size-4" /> : <CircleX className="size-4" />} {status}
        </span>
      </div>
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
        {lines.map(([k, val]) => (
          <div key={k} className="contents">
            <dt className="text-slate-500">{k}</dt>
            <dd className="break-all text-slate-700">{val}</dd>
          </div>
        ))}
      </dl>
      {children}
    </div>
  );
}
