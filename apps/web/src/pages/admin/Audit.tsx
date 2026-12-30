import { useQuery } from '@tanstack/react-query';
import { DatabaseBackup, Download, FileSpreadsheet, Trash } from 'lucide-react';
import { useState } from 'react';
import { useConfirm, useToast } from '@/components/feedback';
import { Alert, Badge, Button, DataTable, EmptyState, ErrorState, Modal, PageHeader, Pagination, SearchInput, Select, Tabs } from '@/components/ui';
import { api, download, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtBytes, fmtDateTime } from '@/lib/format';
import { useAction, useUrlFilters } from '@/lib/hooks';
import { BACKUP_STATUS } from '@/lib/labels';
import { toOptions, useStaff } from '@/lib/queries';
import { SettingsForm } from './Settings';

interface AuditRow {
  id: string;
  userLabel: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  summary: string | null;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
}

interface Backup {
  id: string;
  filename: string;
  size: number;
  status: 'EN_CURSO' | 'COMPLETADA' | 'ERROR';
  method: string;
  error: string | null;
  automatic: boolean;
  createdAt: string;
  createdBy: { name: string } | null;
}

export function AuditPage() {
  const { can } = useAuth();
  const { filters, setFilter } = useUrlFilters({ tab: can('audit.view') ? 'auditoria' : 'copias' });
  return (
    <>
      <PageHeader title="Auditoría y copias de seguridad" subtitle="Trazabilidad de acciones de los usuarios y copias de la base de datos y los archivos" />
      <Tabs
        value={filters.tab}
        onChange={(v) => setFilter({ tab: v })}
        tabs={[
          { value: 'auditoria', label: 'Registro de auditoría', hidden: !can('audit.view') },
          { value: 'copias', label: 'Copias de seguridad', hidden: !can('backups.manage') },
        ]}
      />
      {filters.tab === 'auditoria' ? <AuditLog /> : <Backups />}
    </>
  );
}

function AuditLog() {
  const toast = useToast();
  const staff = useStaff();
  const { filters: f, setFilter } = useUrlFilters({ tab: 'auditoria', q: '', action: '', entity: '', userId: '', from: '', to: '', page: '1' });
  const [open, setOpen] = useState<AuditRow | null>(null);
  const params = { q: f.q, action: f.action, entity: f.entity, userId: f.userId, from: f.from, to: f.to, page: f.page, pageSize: 50 };
  const list = useQuery({ queryKey: ['audit', params], queryFn: () => api.get<Paged<AuditRow> & { actions: string[]; entities: string[] }>('/audit', params) });
  return (
    <>
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-3 lg:grid-cols-7">
        <SearchInput className="lg:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Detalle, usuario o IP…" />
        <Select value={f.action} onChange={(e) => setFilter({ action: e.target.value })} placeholder="Todas las acciones" options={(list.data?.actions ?? []).map((a) => ({ value: a, label: a }))} />
        <Select value={f.entity} onChange={(e) => setFilter({ entity: e.target.value })} placeholder="Todas las entidades" options={(list.data?.entities ?? []).map((a) => ({ value: a, label: a }))} />
        <Select value={f.userId} onChange={(e) => setFilter({ userId: e.target.value })} placeholder="Todos los usuarios" options={toOptions(staff.data)} />
        <input type="date" className="input" value={f.from} onChange={(e) => setFilter({ from: e.target.value })} aria-label="Desde" />
        <input type="date" className="input" value={f.to} onChange={(e) => setFilter({ to: e.target.value })} aria-label="Hasta" />
      </div>
      <div className="mb-3 flex justify-end gap-2">
        <Button icon={<FileSpreadsheet className="size-4" />} onClick={() => download('/audit', { ...params, export: 'xlsx' }).catch(toast.error)}>
          Exportar Excel
        </Button>
        <Button icon={<Download className="size-4" />} onClick={() => download('/audit', { ...params, export: 'csv' }).catch(toast.error)}>
          CSV
        </Button>
      </div>
      <div className="card">
        {list.isError ? (
          <ErrorState error={list.error} retry={list.refetch} />
        ) : (
          <DataTable
            rows={list.data?.items}
            loading={list.isLoading}
            rowKey={(a) => a.id}
            onRowClick={setOpen}
            empty={<EmptyState title="Sin registros" />}
            columns={[
              { header: 'Fecha', cell: (a) => <span className="whitespace-nowrap">{fmtDateTime(a.createdAt)}</span> },
              { header: 'Usuario', cell: (a) => a.userLabel ?? <span className="text-slate-400">Sistema</span> },
              { header: 'Acción', cell: (a) => <Badge tone={/ELIMIN|ANUL|BLOQ|FALLID|REVEL/.test(a.action) ? 'orange' : 'gray'}>{a.action}</Badge> },
              { header: 'Entidad', cell: (a) => <span className="text-xs">{a.entity}</span> },
              { header: 'Detalle', cell: (a) => <span className="line-clamp-1 max-w-md text-sm">{a.summary ?? (a.changes ? `${Object.keys(a.changes).length} campo(s) modificados` : '—')}</span> },
              { header: 'IP', cell: (a) => <span className="font-mono text-xs text-slate-500">{a.ip ?? ''}</span> },
            ]}
          />
        )}
        {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
      {open && (
        <Modal open onClose={() => setOpen(null)} size="lg" title={`${open.action} · ${open.entity}`}>
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-slate-500">Fecha</dt>
            <dd>{fmtDateTime(open.createdAt)}</dd>
            <dt className="text-slate-500">Usuario</dt>
            <dd>{open.userLabel ?? 'Sistema'}</dd>
            <dt className="text-slate-500">Registro</dt>
            <dd className="font-mono text-xs">{open.entityId ?? '—'}</dd>
            <dt className="text-slate-500">Detalle</dt>
            <dd>{open.summary ?? '—'}</dd>
            <dt className="text-slate-500">IP</dt>
            <dd className="font-mono text-xs">{open.ip ?? '—'}</dd>
            <dt className="text-slate-500">Navegador</dt>
            <dd className="text-xs break-all text-slate-600">{open.userAgent ?? '—'}</dd>
          </dl>
          {open.changes && Object.keys(open.changes).length > 0 && (
            <table className="mt-4 min-w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="th">Campo</th>
                  <th className="th">Antes</th>
                  <th className="th">Después</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {Object.entries(open.changes).map(([k, c]) => (
                  <tr key={k}>
                    <td className="px-3 py-1.5 font-mono text-xs">{k}</td>
                    <td className="px-3 py-1.5 text-xs break-all text-red-700">{fmtVal(c?.from)}</td>
                    <td className="px-3 py-1.5 text-xs break-all text-emerald-700">{fmtVal(c?.to)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Modal>
      )}
    </>
  );
}

const fmtVal = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v));

function Backups() {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const list = useQuery({ queryKey: ['backups'], queryFn: () => api.get<Backup[]>('/backups') });
  const create = useAction(() => api.post<Backup>('/backups'), {
    success: (b) => `Copia creada: ${b.filename}`,
    invalidate: [['backups']],
    onError: () => void list.refetch(),
  });
  const remove = useAction((id: string) => api.del(`/backups/${id}`), { success: 'Copia eliminada', invalidate: [['backups']] });
  return (
    <>
      {can('settings.manage') && (
        <SettingsForm
          title="Copias automáticas"
          fields={[
            { key: 'backupAutoEnabled', label: 'Realizar una copia automática cada día', kind: 'bool', span: 3 },
            { key: 'backupHour', label: 'Hora de la copia (0-23)', kind: 'num' },
            { key: 'backupRetention', label: 'Copias automáticas a conservar', kind: 'num' },
          ]}
          note="Guarde periódicamente una copia fuera del servidor (otro disco, nube cifrada). Ver docs/OPERACION.md para restaurar."
        />
      )}
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-slate-600">Cada copia incluye la base de datos completa{' '}y, con almacenamiento local, los archivos adjuntos (fotos, firmas, documentos).</p>
        <Button
          variant="primary"
          icon={<DatabaseBackup className="size-4" />}
          loading={create.isPending}
          onClick={() => create.mutate()}
        >
          Crear copia ahora
        </Button>
      </div>
      <div className="card">
        {list.isError ? (
          <ErrorState error={list.error} retry={list.refetch} />
        ) : (
          <DataTable
            rows={list.data}
            loading={list.isLoading}
            rowKey={(b) => b.id}
            empty={<EmptyState icon={<DatabaseBackup className="size-6" />} title="No hay copias de seguridad" description="Cree la primera copia o active las copias automáticas." />}
            columns={[
              { header: 'Fecha', cell: (b) => fmtDateTime(b.createdAt) },
              { header: 'Archivo', cell: (b) => <><span className="font-mono text-xs">{b.filename}</span>{b.error && <span className="block text-xs text-red-600">{b.error}</span>}</> },
              { header: 'Tipo', cell: (b) => (b.automatic ? 'Automática' : `Manual · ${b.createdBy?.name ?? ''}`) },
              { header: 'Tamaño', align: 'right', cell: (b) => (b.size ? fmtBytes(b.size) : '—') },
              { header: 'Estado', cell: (b) => <Badge tone={b.status === 'COMPLETADA' ? 'green' : b.status === 'ERROR' ? 'red' : 'blue'}>{BACKUP_STATUS[b.status]}</Badge> },
              {
                header: '',
                align: 'right',
                cell: (b) => (
                  <span className="flex justify-end gap-1">
                    {b.status === 'COMPLETADA' && (
                      <Button size="sm" variant="ghost" icon={<Download className="size-3.5" />} onClick={() => download(`/backups/${b.id}/download`).catch(toast.error)}>
                        Descargar
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Trash className="size-3.5" />}
                      onClick={async () => {
                        const r = await confirm({ title: 'Eliminar copia', message: `Se borrará el archivo ${b.filename}.`, confirmLabel: 'Eliminar', danger: true });
                        if (r.confirmed) remove.mutate(b.id);
                      }}
                    >
                      Eliminar
                    </Button>
                  </span>
                ),
              },
            ]}
          />
        )}
      </div>
      <Alert tone="orange" className="mt-4">
        Las copias contienen datos personales de clientes y deben custodiarse cifradas y con acceso restringido (RGPD). Los códigos de acceso a dispositivos se guardan cifrados y no pueden leerse sin la clave del servidor.
      </Alert>
    </>
  );
}

