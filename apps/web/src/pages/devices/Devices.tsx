import { useQuery } from '@tanstack/react-query';
import { Download, FileSpreadsheet, Pencil, Plus, ShieldCheck, Tag, Trash } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AttachmentGallery, type Attachment } from '@/components/Attachments';
import { DeviceFormModal, type Device } from '@/components/forms';
import { useConfirm, useToast } from '@/components/feedback';
import { Badge, Button, Card, DataTable, DefinitionList, EmptyState, ErrorState, Loading, PageHeader, Pagination, SearchInput, Select } from '@/components/ui';
import { api, download, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate } from '@/lib/format';
import { useAction, useUrlFilters, useOpenDocument } from '@/lib/hooks';
import { OUTCOME, TICKET_STATUS, TICKET_STATUS_TONE, type TicketStatus } from '@/lib/labels';
import { toOptions, useCategories } from '@/lib/queries';

type DeviceRow = Device & { client: { id: string; name: string; code: string }; _count: { tickets: number } };

export function DevicesPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const cats = useCategories();
  const { filters, setFilter } = useUrlFilters({ q: '', categoryId: '', page: '1' });
  const params = { q: filters.q, categoryId: filters.categoryId, page: filters.page, pageSize: 25 };
  const q = useQuery({ queryKey: ['devices', params], queryFn: () => api.get<Paged<DeviceRow>>('/devices', params) });
  return (
    <>
      <PageHeader
        title="Equipos"
        subtitle="Dispositivos registrados de todos los clientes. Para registrar uno nuevo, hágalo desde la ficha del cliente o en la recepción."
        actions={
          <>
            <Button icon={<FileSpreadsheet className="size-4" />} onClick={() => download('/devices', { ...params, export: 'xlsx' }).catch(toast.error)}>
              Excel
            </Button>
            <Button icon={<Download className="size-4" />} onClick={() => download('/devices', { ...params, export: 'csv' }).catch(toast.error)}>
              CSV
            </Button>
          </>
        }
      />
      <div className="card">
        <div className="flex flex-wrap gap-2 border-b border-slate-100 p-3">
          <SearchInput className="w-full sm:w-80" value={filters.q} onChange={(v) => setFilter({ q: v })} placeholder="Nº de serie, inventario, marca, modelo o cliente…" />
          <Select className="w-56" value={filters.categoryId} onChange={(e) => setFilter({ categoryId: e.target.value })} placeholder="Todos los tipos" options={toOptions(cats.data, true)} />
        </div>
        {q.isError ? (
          <ErrorState error={q.error} retry={q.refetch} />
        ) : (
          <DataTable
            rows={q.data?.items}
            loading={q.isLoading}
            rowKey={(r) => r.id}
            onRowClick={(r) => navigate(`/equipos/${r.id}`)}
            empty={<EmptyState title="No hay equipos que coincidan" />}
            columns={[
              { header: 'Tipo', cell: (r) => r.category.name },
              { header: 'Marca y modelo', cell: (r) => <span className="font-medium">{r.brand} {r.model}</span> },
              { header: 'Nº serie', cell: (r) => r.serialNumber ?? '—' },
              { header: 'Inventario', cell: (r) => r.inventoryNumber ?? '—' },
              { header: 'Cliente', cell: (r) => r.client.name },
              { header: 'Intervenciones', align: 'center', cell: (r) => r._count.tickets },
              { header: 'Alta', cell: (r) => fmtDate(r.createdAt) },
            ]}
          />
        )}
        {q.data && <Pagination page={q.data.page} pages={q.data.pages} total={q.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
    </>
  );
}

interface DeviceDetail extends Device {
  client: { id: string; name: string; code: string; phone: string | null; email: string | null };
  attachments: Attachment[];
  warranties: { id: string; startDate: string; endDate: string; status: string; ticket: { id: string; number: string } }[];
  tickets: {
    id: string;
    number: string;
    status: TicketStatus;
    receivedAt: string;
    deliveredAt: string | null;
    problemDescription: string;
    outcome: string | null;
    isWarranty: boolean;
    assignedTech: { name: string } | null;
    technicalReport: { diagnosis: string | null; solution: string | null } | null;
  }[];
}

export function DeviceDetailPage() {
  const openDoc = useOpenDocument();
  const { id = '' } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: ['device', id], queryFn: () => api.get<DeviceDetail>(`/devices/${id}`) });
  const remove = useAction(() => api.del(`/devices/${id}`), { success: 'Equipo eliminado', invalidate: [['devices']], onSuccess: () => navigate('/equipos') });
  if (q.isLoading) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} retry={q.refetch} />;
  const d = q.data!;
  const activeWarranty = d.warranties.find((w) => w.status === 'ACTIVA' && new Date(w.endDate) >= new Date());

  return (
    <>
      <PageHeader
        back={
          <Link to={`/clientes/${d.client.id}`} className="mb-1 inline-block text-xs link">
            ← {d.client.name}
          </Link>
        }
        title={
          <span className="flex flex-wrap items-center gap-2">
            {d.brand} {d.model} {!d.active && <Badge>Inactivo</Badge>}
            {activeWarranty && (
              <Badge tone="green">
                <ShieldCheck className="size-3" /> En garantía hasta {fmtDate(activeWarranty.endDate)}
              </Badge>
            )}
          </span>
        }
        subtitle={`${d.category.name}${d.serialNumber ? ` · S/N ${d.serialNumber}` : ''}`}
        actions={
          <>
            <Button icon={<Tag className="size-4" />} onClick={() => openDoc(`/devices/${d.id}/label.pdf`)}>
              Etiqueta QR
            </Button>
            {can('devices.update') && (
              <Button icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
                Editar
              </Button>
            )}
            {can('tickets.create') && (
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => navigate(`/tickets/nuevo?cliente=${d.client.id}`)}>
                Nueva reparación
              </Button>
            )}
            {can('devices.delete') && d.tickets.length === 0 && (
              <Button
                variant="ghost"
                className="text-red-600"
                icon={<Trash className="size-4" />}
                onClick={async () => (await confirm({ title: 'Eliminar equipo', danger: true, confirmLabel: 'Eliminar' })).confirmed && remove.mutate()}
              >
                Eliminar
              </Button>
            )}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title="Ficha del equipo" className="lg:col-span-2">
          <DefinitionList
            items={[
              ['Propietario', <Link key="c" to={`/clientes/${d.client.id}`} className="link">{d.client.name} ({d.client.code})</Link>],
              ['Categoría', d.category.name],
              ['Marca', d.brand],
              ['Modelo', d.model],
              ['Número de serie', d.serialNumber],
              ['Número de inventario', d.inventoryNumber],
              ['Fecha de compra', d.purchaseDate ? fmtDate(d.purchaseDate) : null],
              ['Alta', fmtDate(d.createdAt)],
              ['Estado físico', d.physicalCondition],
              ['Accesorios', d.accessories],
            ]}
          />
          {(d.description || d.notes) && (
            <div className="mt-4 grid gap-4 border-t border-slate-100 pt-3 md:grid-cols-2">
              <div>
                <p className="text-xs text-slate-500">Descripción / configuración</p>
                <p className="whitespace-pre-line">{d.description ?? '—'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Notas internas</p>
                <p className="whitespace-pre-line">{d.notes ?? '—'}</p>
              </div>
            </div>
          )}
        </Card>
        <Card title="Garantías">
          {d.warranties.length ? (
            <ul className="space-y-2 text-sm">
              {d.warranties.map((w) => (
                <li key={w.id} className="flex items-center justify-between">
                  <Link to={`/tickets/${w.ticket.id}`} className="link">
                    {w.ticket.number}
                  </Link>
                  <span>
                    {fmtDate(w.startDate)} – {fmtDate(w.endDate)}
                  </span>
                  {w.status !== 'ACTIVA' ? <Badge tone="red">Anulada</Badge> : new Date(w.endDate) < new Date() ? <Badge>Caducada</Badge> : <Badge tone="green">Vigente</Badge>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">Sin garantías.</p>
          )}
        </Card>
      </div>
      <Card title="Historial de intervenciones" className="mt-4" bodyClassName="p-0">
        <DataTable
          rows={d.tickets}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate(`/tickets/${r.id}`)}
          empty={<EmptyState title="Sin intervenciones" />}
          columns={[
            { header: 'Ticket', cell: (r) => <span className="font-medium text-action-700">{r.number}</span> },
            { header: 'Entrada', cell: (r) => fmtDate(r.receivedAt) },
            { header: 'Avería', cell: (r) => <span className="line-clamp-2 max-w-sm">{r.problemDescription}</span> },
            { header: 'Diagnóstico / solución', cell: (r) => <span className="line-clamp-2 max-w-sm text-xs text-slate-600">{r.technicalReport?.solution ?? r.technicalReport?.diagnosis ?? '—'}</span> },
            { header: 'Técnico', cell: (r) => r.assignedTech?.name ?? '—' },
            { header: 'Estado', cell: (r) => <Badge tone={TICKET_STATUS_TONE[r.status]}>{TICKET_STATUS[r.status]}</Badge> },
            { header: 'Resultado', cell: (r) => (r.outcome ? OUTCOME[r.outcome] : '—') },
          ]}
        />
      </Card>
      <Card title="Fotografías del equipo" className="mt-4">
        <AttachmentGallery items={d.attachments} uploadPath={`/devices/${d.id}/photos`} onChanged={q.refetch} canUpload={can('devices.update', 'devices.create')} canManage={can('devices.update')} />
      </Card>
      {editing && <DeviceFormModal open onClose={() => setEditing(false)} clientId={d.client.id} device={d} />}
    </>
  );
}
