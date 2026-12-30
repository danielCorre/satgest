import { useQuery } from '@tanstack/react-query';
import { Boxes, ClipboardList, Download, FileSpreadsheet, Pencil, Plus, Scale, Trash, TriangleExclamationPoint, Truck, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useConfirm, useToast } from '@/components/feedback';
import { Alert, Badge, Button, Card, Checkbox, DataTable, DefinitionList, EmptyState, ErrorState, Input, Loading, Modal, PageHeader, Pagination, SearchInput, Select, StatCard, Tabs, Textarea } from '@/components/ui';
import { api, download, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtDateTime, fmtMoney, fmtNumber, toInputDate } from '@/lib/format';
import { clean, useAction, useUrlFilters } from '@/lib/hooks';
import { MOVEMENT_TYPE, PART_REQUEST_STATUS, PART_REQUEST_TONE, options } from '@/lib/labels';
import { useTaxRates } from '@/lib/queries';

// ───────────────────────── Tipos ─────────────────────────

export interface Product {
  id: string;
  code: string;
  reference: string | null;
  name: string;
  description: string | null;
  category: string | null;
  manufacturer: string | null;
  supplierId: string | null;
  supplier: { id: string; name: string } | null;
  purchasePrice: number;
  salePrice: number;
  taxRate: number;
  stock: number;
  minStock: number;
  location: string | null;
  serialTracked: boolean;
  active: boolean;
  lowStock: boolean;
}

interface Movement {
  id: string;
  type: string;
  quantity: number;
  stockAfter: number;
  unitCost: number | null;
  reason: string | null;
  documentRef: string | null;
  serials: string[];
  createdAt: string;
  product?: { id: string; code: string; name: string };
  user: { name: string };
  ticket: { id: string; number: string } | null;
  supplier: { id: string; name: string } | null;
}

interface Supplier {
  id: string;
  name: string;
  taxId: string | null;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  website: string | null;
  paymentTerms: string | null;
  notes: string | null;
  active: boolean;
  _count?: { products: number; partRequests: number };
}

interface PartRequest {
  id: string;
  description: string;
  quantity: number;
  status: string;
  notes: string | null;
  expectedAt: string | null;
  createdAt: string;
  ticket: { id: string; number: string; status: string };
  product: { id: string; code: string; name: string; stock: number } | null;
  supplier: { id: string; name: string } | null;
  requestedBy: { id: string; name: string };
}

const useSuppliers = () => useQuery({ queryKey: ['suppliers', 'options'], queryFn: () => api.get<Paged<Supplier>>('/inventory/suppliers', { pageSize: 500 }), staleTime: 60_000 });
const splitSerials = (s: string) =>
  s
    .split(/[\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);

// ───────────────────────── Página principal ─────────────────────────

type Tab = 'productos' | 'movimientos' | 'proveedores' | 'solicitudes';

export function InventoryPage() {
  const { can } = useAuth();
  const navigate = useNavigate();
  const { filters, setFilter } = useUrlFilters({ tab: 'productos' });
  const tab = filters.tab as Tab;
  const summary = useQuery({
    queryKey: ['inventory-summary'],
    queryFn: () => api.get<{ stockValue: number; units: number; products: number; lowStock: number; openRequests: number }>('/inventory/summary'),
  });
  const s = summary.data;
  return (
    <>
      <PageHeader title="Inventario" subtitle="Repuestos, materiales, movimientos de stock y proveedores" />
      {s && (
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Valor del stock (coste)" value={fmtMoney(s.stockValue)} hint={`${fmtNumber(s.units)} unidades`} icon={<Wallet className="size-5" />} tone="navy" />
          <StatCard label="Productos activos" value={fmtNumber(s.products)} icon={<Boxes className="size-5" />} />
          <StatCard
            label="Bajo stock mínimo"
            value={s.lowStock}
            icon={<TriangleExclamationPoint className="size-5" />}
            tone={s.lowStock ? 'red' : 'green'}
            onClick={() => navigate('/inventario?tab=productos&lowStock=true')}
          />
          <StatCard label="Solicitudes de repuesto abiertas" value={s.openRequests} icon={<ClipboardList className="size-5" />} tone={s.openRequests ? 'orange' : 'green'} onClick={() => setFilter({ tab: 'solicitudes' })} />
        </div>
      )}
      <Tabs<Tab>
        value={tab}
        onChange={(v) => setFilter({ tab: v })}
        tabs={[
          { value: 'productos', label: 'Productos' },
          { value: 'movimientos', label: 'Movimientos' },
          { value: 'proveedores', label: 'Proveedores', hidden: !can('suppliers.view', 'suppliers.manage') },
          { value: 'solicitudes', label: 'Solicitudes de repuestos', count: s?.openRequests },
        ]}
      />
      {tab === 'productos' && <ProductsTab />}
      {tab === 'movimientos' && <MovementsTab />}
      {tab === 'proveedores' && <SuppliersTab />}
      {tab === 'solicitudes' && <PartRequestsTab />}
    </>
  );
}

// ───────────────────────── Productos ─────────────────────────

function ProductsTab() {
  const { can } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { filters: f, setFilter } = useUrlFilters({ tab: 'productos', q: '', category: '', supplierId: '', lowStock: '', active: 'true', page: '1' });
  const [creating, setCreating] = useState(false);
  const cats = useQuery({ queryKey: ['inventory-categories'], queryFn: () => api.get<string[]>('/inventory/categories') });
  const suppliers = useSuppliers();
  const params = { q: f.q, category: f.category, supplierId: f.supplierId, lowStock: f.lowStock, active: f.active, page: f.page, pageSize: 25 };
  const list = useQuery({ queryKey: ['products', params], queryFn: () => api.get<Paged<Product>>('/inventory/products', params) });
  return (
    <>
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-6">
        <SearchInput className="lg:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Nombre, código, referencia o fabricante…" />
        <Select value={f.category} onChange={(e) => setFilter({ category: e.target.value })} placeholder="Todas las categorías" options={(cats.data ?? []).map((c) => ({ value: c, label: c }))} />
        <Select value={f.supplierId} onChange={(e) => setFilter({ supplierId: e.target.value })} placeholder="Todos los proveedores" options={(suppliers.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))} />
        <Select
          value={f.active}
          onChange={(e) => setFilter({ active: e.target.value })}
          options={[
            { value: 'true', label: 'Activos' },
            { value: 'false', label: 'Inactivos' },
            { value: 'all', label: 'Todos' },
          ]}
        />
        <Checkbox label="Bajo mínimo" checked={f.lowStock === 'true'} onChange={(e) => setFilter({ lowStock: e.target.checked ? 'true' : '' })} />
      </div>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        <Button icon={<FileSpreadsheet className="size-4" />} onClick={() => download('/inventory/products', { ...params, export: 'xlsx' }).catch(toast.error)}>
          Excel
        </Button>
        <Button icon={<Download className="size-4" />} onClick={() => download('/inventory/products', { ...params, export: 'csv' }).catch(toast.error)}>
          CSV
        </Button>
        {can('inventory.manage') && (
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
            Nuevo producto
          </Button>
        )}
      </div>
      <div className="card">
        {list.isError ? (
          <ErrorState error={list.error} retry={list.refetch} />
        ) : (
          <DataTable
            rows={list.data?.items}
            loading={list.isLoading}
            rowKey={(p) => p.id}
            onRowClick={(p) => navigate(`/inventario/productos/${p.id}`)}
            empty={<EmptyState title="No hay productos" description="Registre repuestos y materiales para controlar su stock y usarlos en reparaciones y presupuestos." />}
            columns={[
              { header: 'Código', cell: (p) => <span className="font-mono text-xs">{p.code}</span> },
              {
                header: 'Producto',
                cell: (p) => (
                  <>
                    <span className="font-medium">{p.name}</span>
                    {!p.active && <Badge className="ml-2">Inactivo</Badge>}
                    <span className="block text-xs text-slate-500">{[p.manufacturer, p.reference].filter(Boolean).join(' · ')}</span>
                  </>
                ),
              },
              { header: 'Categoría', cell: (p) => p.category ?? '—' },
              { header: 'Ubicación', cell: (p) => p.location ?? '—' },
              { header: 'Coste', align: 'right', cell: (p) => fmtMoney(p.purchasePrice) },
              { header: 'PVP (sin IVA)', align: 'right', cell: (p) => fmtMoney(p.salePrice) },
              {
                header: 'Stock',
                align: 'right',
                cell: (p) => (
                  <span className={p.lowStock ? 'font-semibold text-red-600' : 'font-semibold'}>
                    {p.stock}
                    {p.minStock > 0 && <span className="font-normal text-slate-400"> / mín. {p.minStock}</span>}
                  </span>
                ),
              },
            ]}
          />
        )}
        {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
      {creating && <ProductFormModal onClose={() => setCreating(false)} onSaved={(p) => navigate(`/inventario/productos/${p.id}`)} />}
    </>
  );
}

function ProductFormModal({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved?: (p: Product) => void }) {
  const taxes = useTaxRates();
  const suppliers = useSuppliers();
  const cats = useQuery({ queryKey: ['inventory-categories'], queryFn: () => api.get<string[]>('/inventory/categories') });
  const [v, setV] = useState({
    code: product?.code ?? '',
    reference: product?.reference ?? '',
    name: product?.name ?? '',
    description: product?.description ?? '',
    category: product?.category ?? '',
    manufacturer: product?.manufacturer ?? '',
    supplierId: product?.supplierId ?? '',
    purchasePrice: String(product?.purchasePrice ?? '0'),
    salePrice: String(product?.salePrice ?? '0'),
    taxRate: String(product?.taxRate ?? taxes.data?.find((t) => t.isDefault)?.rate ?? 21),
    minStock: String(product?.minStock ?? '0'),
    location: product?.location ?? '',
    serialTracked: product?.serialTracked ?? false,
    active: product?.active ?? true,
    initialStock: '0',
    initialSerials: '',
  });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const num = (s: string) => Number(s.replace(',', '.')) || 0;
  const save = useAction(
    () => {
      const base = clean({
        code: v.code,
        reference: v.reference,
        name: v.name,
        description: v.description,
        category: v.category,
        manufacturer: v.manufacturer,
        supplierId: v.supplierId,
        location: v.location,
      });
      const payload = { ...base, purchasePrice: num(v.purchasePrice), salePrice: num(v.salePrice), taxRate: num(v.taxRate), minStock: Math.trunc(num(v.minStock)), serialTracked: v.serialTracked, active: v.active };
      return product
        ? api.patch<Product>(`/inventory/products/${product.id}`, payload)
        : api.post<Product>('/inventory/products', { ...payload, initialStock: Math.trunc(num(v.initialStock)), initialSerials: splitSerials(v.initialSerials) });
    },
    {
      success: product ? 'Producto actualizado' : 'Producto creado',
      invalidate: [['products'], ['product'], ['inventory-summary'], ['inventory-categories']],
      onSuccess: (p) => {
        onSaved?.(p);
        onClose();
      },
    },
  );
  const e = save.fieldErrors;
  const margin = num(v.salePrice) > 0 && num(v.purchasePrice) > 0 ? Math.round(((num(v.salePrice) - num(v.purchasePrice)) / num(v.salePrice)) * 1000) / 10 : null;
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={product ? `Editar ${product.code}` : 'Nuevo producto'}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Input wrapperClassName="sm:col-span-2" label="Nombre" required value={v.name} onChange={(x) => set({ name: x.target.value })} error={e.name} />
        <Input label="Código" value={v.code} onChange={(x) => set({ code: x.target.value })} error={e.code} hint={product ? undefined : 'Vacío: se asigna automáticamente'} />
        <Input label="Referencia del fabricante" value={v.reference} onChange={(x) => set({ reference: x.target.value })} />
        <Input label="Fabricante" value={v.manufacturer} onChange={(x) => set({ manufacturer: x.target.value })} />
        <div>
          <Input label="Categoría" list="product-categories" value={v.category} onChange={(x) => set({ category: x.target.value })} />
          <datalist id="product-categories">
            {(cats.data ?? []).map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </div>
        <Select label="Proveedor habitual" value={v.supplierId} onChange={(x) => set({ supplierId: x.target.value })} placeholder="Sin proveedor" options={(suppliers.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))} />
        <Input label="Ubicación en almacén" value={v.location} onChange={(x) => set({ location: x.target.value })} placeholder="Estantería, cajón…" />
        <Input label="Stock mínimo" inputMode="numeric" value={v.minStock} onChange={(x) => set({ minStock: x.target.value })} error={e.minStock} hint="0 = sin alerta" />
        <Input label="Precio de coste (€)" inputMode="decimal" value={v.purchasePrice} onChange={(x) => set({ purchasePrice: x.target.value })} error={e.purchasePrice} />
        <Input label="Precio de venta sin IVA (€)" inputMode="decimal" value={v.salePrice} onChange={(x) => set({ salePrice: x.target.value })} error={e.salePrice} hint={margin !== null ? `Margen: ${margin} %` : undefined} />
        <Select label="IVA" value={v.taxRate} onChange={(x) => set({ taxRate: x.target.value })} options={(taxes.data ?? []).filter((t) => t.active).map((t) => ({ value: String(t.rate), label: `${t.name} (${t.rate} %)` }))} />
        <Textarea wrapperClassName="sm:col-span-3" label="Descripción" rows={2} value={v.description} onChange={(x) => set({ description: x.target.value })} />
        <div className="flex flex-wrap gap-6 sm:col-span-3">
          <Checkbox label="Control por número de serie" checked={v.serialTracked} disabled={Boolean(product && product.stock > 0)} onChange={(x) => set({ serialTracked: x.target.checked })} />
          {product && <Checkbox label="Activo" checked={v.active} onChange={(x) => set({ active: x.target.checked })} />}
        </div>
        {!product && (
          <>
            <Input label="Stock inicial" inputMode="numeric" value={v.initialStock} onChange={(x) => set({ initialStock: x.target.value })} error={e.initialStock} />
            {v.serialTracked && Number(v.initialStock) > 0 && (
              <Textarea wrapperClassName="sm:col-span-2" label={`Números de serie (${splitSerials(v.initialSerials).length}/${v.initialStock})`} hint="Uno por línea" rows={3} value={v.initialSerials} onChange={(x) => set({ initialSerials: x.target.value })} />
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

// ───────────────────────── Ficha de producto ─────────────────────────

export function ProductDetailPage() {
  const { id } = useParams();
  const { can } = useAuth();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [moving, setMoving] = useState(false);
  const q = useQuery({ queryKey: ['product', id], queryFn: () => api.get<Product & { supplier: Supplier | null; serials: { id: string; serialNumber: string; createdAt: string }[]; movements: Movement[] }>(`/inventory/products/${id}`) });
  const remove = useAction(() => api.del<{ deleted?: boolean; deactivated?: boolean }>(`/inventory/products/${id}`), {
    success: (r) => (r.deleted ? 'Producto eliminado' : 'Producto desactivado (tiene movimientos o documentos asociados)'),
    invalidate: [['products'], ['product', id], ['inventory-summary']],
    onSuccess: (r) => r.deleted && navigate('/inventario'),
  });
  if (q.isLoading) return <Loading />;
  if (q.isError || !q.data) return <ErrorState error={q.error} retry={q.refetch} />;
  const p = q.data;
  return (
    <>
      <PageHeader
        back={<Link to="/inventario" className="link text-sm">← Inventario</Link>}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {p.name}
            {!p.active && <Badge>Inactivo</Badge>}
            {p.lowStock && <Badge tone="red">Bajo mínimo</Badge>}
          </span>
        }
        subtitle={<span className="font-mono">{p.code}</span>}
        actions={
          <>
            {can('inventory.movements') && (
              <Button variant="primary" icon={<Scale className="size-4" />} onClick={() => setMoving(true)}>
                Movimiento de stock
              </Button>
            )}
            {can('inventory.manage') && (
              <>
                <Button icon={<Pencil className="size-4" />} onClick={() => setEditing(true)}>
                  Editar
                </Button>
                {p.active && (
                  <Button
                    variant="danger"
                    icon={<Trash className="size-4" />}
                    onClick={async () => {
                      const r = await confirm({ title: 'Eliminar producto', message: 'Si el producto tiene movimientos o aparece en documentos se desactivará en lugar de eliminarse, para conservar el historial.', confirmLabel: 'Continuar', danger: true });
                      if (r.confirmed) remove.mutate();
                    }}
                  >
                    Eliminar
                  </Button>
                )}
              </>
            )}
          </>
        }
      />
      <div className="grid gap-4 lg:grid-cols-3">
        <StatCard label="Stock actual" value={p.stock} hint={p.minStock ? `Mínimo: ${p.minStock}` : 'Sin stock mínimo'} tone={p.lowStock ? 'red' : 'green'} icon={<Boxes className="size-5" />} />
        <StatCard label="Precio de venta (sin IVA)" value={fmtMoney(p.salePrice)} hint={`IVA ${p.taxRate} % · coste ${fmtMoney(p.purchasePrice)}`} icon={<Wallet className="size-5" />} tone="navy" />
        <StatCard label="Valor en almacén (coste)" value={fmtMoney(p.stock * p.purchasePrice)} icon={<Wallet className="size-5" />} tone="gray" />
      </div>
      <div className="mt-4 grid gap-4 xl:grid-cols-[1fr_340px]">
        <Card title="Historial de movimientos" bodyClassName="p-0">
          <MovementsTable rows={p.movements} showProduct={false} />
        </Card>
        <div className="space-y-4">
          <Card title="Datos">
            <DefinitionList
              cols={1}
              items={[
                ['Referencia', p.reference ?? '—'],
                ['Fabricante', p.manufacturer ?? '—'],
                ['Categoría', p.category ?? '—'],
                ['Ubicación', p.location ?? '—'],
                ['Proveedor', p.supplier?.name ?? '—'],
                ['Nº de serie', p.serialTracked ? 'Controlado por número de serie' : 'No'],
                ...(p.description ? ([['Descripción', p.description]] as [string, string][]) : []),
              ]}
            />
          </Card>
          {p.serialTracked && (
            <Card title={`Números de serie en stock (${p.serials.length})`}>
              {p.serials.length ? (
                <ul className="max-h-64 space-y-1 overflow-y-auto font-mono text-xs">
                  {p.serials.map((s) => (
                    <li key={s.id} className="flex justify-between">
                      <span>{s.serialNumber}</span>
                      <span className="text-slate-400">{fmtDate(s.createdAt)}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-slate-500">Sin unidades en stock.</p>
              )}
            </Card>
          )}
        </div>
      </div>
      {editing && <ProductFormModal product={p} onClose={() => setEditing(false)} />}
      {moving && <MovementModal product={p} serialsInStock={p.serials.map((s) => s.serialNumber)} onClose={() => setMoving(false)} />}
    </>
  );
}

function MovementsTable({ rows, showProduct, loading }: { rows: Movement[] | undefined; showProduct: boolean; loading?: boolean }) {
  return (
    <DataTable
      rows={rows}
      loading={loading}
      rowKey={(m) => m.id}
      empty={<p className="p-4 text-center text-sm text-slate-500">Sin movimientos</p>}
      columns={[
        { header: 'Fecha', cell: (m) => fmtDateTime(m.createdAt) },
        ...(showProduct ? [{ header: 'Producto', cell: (m: Movement) => (m.product ? <Link className="link" to={`/inventario/productos/${m.product.id}`}>{m.product.code} · {m.product.name}</Link> : '—') }] : []),
        { header: 'Tipo', cell: (m) => <Badge tone={m.quantity >= 0 ? 'green' : 'orange'}>{MOVEMENT_TYPE[m.type]}</Badge> },
        { header: 'Cantidad', align: 'right', cell: (m) => <span className="font-medium">{m.quantity > 0 ? `+${m.quantity}` : m.quantity}</span> },
        { header: 'Stock', align: 'right', cell: (m) => m.stockAfter },
        {
          header: 'Detalle',
          cell: (m) => (
            <span className="text-xs">
              {m.reason}
              {m.ticket && (
                <>
                  {' '}
                  <Link className="link" to={`/tickets/${m.ticket.id}`}>
                    {m.ticket.number}
                  </Link>
                </>
              )}
              {m.documentRef && <span className="block text-slate-500">Doc.: {m.documentRef}</span>}
              {m.supplier && <span className="block text-slate-500">{m.supplier.name}</span>}
              {m.serials.length > 0 && <span className="block font-mono text-slate-500">S/N: {m.serials.join(', ')}</span>}
            </span>
          ),
        },
        { header: 'Coste', align: 'right', cell: (m) => (m.unitCost !== null ? fmtMoney(m.unitCost) : '—') },
        { header: 'Usuario', cell: (m) => m.user.name },
      ]}
    />
  );
}

function MovementModal({ product, serialsInStock, onClose }: { product?: Product; serialsInStock?: string[]; onClose: () => void }) {
  const suppliers = useSuppliers();
  const [picked, setPicked] = useState<Product | null>(product ?? null);
  const [v, setV] = useState({ type: 'ENTRADA', quantity: '1', unitCost: product ? String(product.purchasePrice) : '', reason: '', documentRef: '', supplierId: product?.supplierId ?? '', serials: '' });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const serials = useQuery({ queryKey: ['serials', picked?.id], queryFn: () => api.get<{ serialNumber: string }[]>(`/inventory/products/${picked!.id}/serials`), enabled: Boolean(picked?.serialTracked && !serialsInStock) });
  const available = serialsInStock ?? serials.data?.map((s) => s.serialNumber) ?? [];
  const save = useAction(
    () =>
      api.post('/inventory/movements', {
        productId: picked!.id,
        type: v.type,
        quantity: Number(v.quantity),
        unitCost: v.type === 'ENTRADA' && v.unitCost !== '' ? Number(v.unitCost.replace(',', '.')) : undefined,
        reason: v.reason || null,
        documentRef: v.documentRef || null,
        supplierId: v.type === 'ENTRADA' ? v.supplierId || null : null,
        serials: picked?.serialTracked ? splitSerials(v.serials) : [],
      }),
    { success: 'Movimiento registrado', invalidate: [['products'], ['product'], ['movements'], ['inventory-summary'], ['serials']], onSuccess: onClose },
  );
  const isAdjust = v.type === 'AJUSTE';
  return (
    <Modal
      open
      onClose={onClose}
      title="Movimiento de stock"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!picked} loading={save.isPending} onClick={() => save.mutate()}>
            Registrar
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">{product ? <p className="text-sm"><strong>{product.code}</strong> · {product.name} · stock actual <strong>{product.stock}</strong></p> : <ProductPicker value={picked} onChange={setPicked} />}</div>
        <Select
          label="Tipo"
          value={v.type}
          onChange={(e) => set({ type: e.target.value })}
          options={[
            { value: 'ENTRADA', label: 'Entrada (compra, recepción)' },
            { value: 'SALIDA', label: 'Salida (rotura, venta directa, devolución a proveedor)' },
            ...(picked?.serialTracked ? [] : [{ value: 'AJUSTE', label: 'Ajuste por inventario físico' }]),
          ]}
        />
        <Input label={isAdjust ? 'Stock real contado' : 'Cantidad'} inputMode="numeric" required value={v.quantity} onChange={(e) => set({ quantity: e.target.value })} error={save.fieldErrors.quantity} />
        {v.type === 'ENTRADA' && (
          <>
            <Input label="Coste unitario (€)" inputMode="decimal" value={v.unitCost} onChange={(e) => set({ unitCost: e.target.value })} />
            <Select label="Proveedor" value={v.supplierId} onChange={(e) => set({ supplierId: e.target.value })} placeholder="Sin proveedor" options={(suppliers.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))} />
          </>
        )}
        <Input label="Documento (albarán, factura…)" value={v.documentRef} onChange={(e) => set({ documentRef: e.target.value })} />
        <Input label={isAdjust ? 'Motivo del ajuste' : 'Motivo'} required={isAdjust} value={v.reason} onChange={(e) => set({ reason: e.target.value })} />
        {picked?.serialTracked && (
          <div className="sm:col-span-2">
            <Textarea label={`Números de serie (${splitSerials(v.serials).length}/${v.quantity || 0})`} hint="Uno por línea" rows={3} value={v.serials} onChange={(e) => set({ serials: e.target.value })} />
            {v.type === 'SALIDA' && available.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {available.map((s) => (
                  <button key={s} type="button" className="rounded border border-slate-200 px-1.5 py-0.5 font-mono text-xs hover:bg-action-50" onClick={() => set({ serials: [...splitSerials(v.serials), s].join('\n') })}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function ProductPicker({ value, onChange, label = 'Producto' }: { value: Pick<Product, 'id' | 'code' | 'name'> | null; onChange: (p: Product | null) => void; label?: string }) {
  const [q, setQ] = useState('');
  const hits = useQuery({ queryKey: ['products', 'picker', q], queryFn: () => api.get<Paged<Product>>('/inventory/products', { q, pageSize: 8 }), enabled: q.length >= 2 && !value });
  if (value)
    return (
      <div>
        <p className="label">{label}</p>
        <div className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
          <span>
            <span className="font-mono text-xs text-slate-500">{value.code}</span> {value.name}
          </span>
          <button type="button" className="link text-xs" onClick={() => onChange(null)}>
            Cambiar
          </button>
        </div>
      </div>
    );
  return (
    <div>
      <Input label={label} placeholder="Buscar por nombre, código o referencia…" value={q} onChange={(e) => setQ(e.target.value)} />
      {q.length >= 2 && (
        <ul className="mt-1 max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
          {hits.data?.items.map((p) => (
            <li key={p.id}>
              <button type="button" className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-action-50" onClick={() => onChange(p)}>
                <span>
                  <span className="font-mono text-xs text-slate-500">{p.code}</span> {p.name}
                </span>
                <span className="text-xs text-slate-500">stock {p.stock}</span>
              </button>
            </li>
          ))}
          {hits.data?.items.length === 0 && <li className="px-3 py-2 text-sm text-slate-500">Sin resultados</li>}
        </ul>
      )}
    </div>
  );
}

// ───────────────────────── Movimientos ─────────────────────────

function MovementsTab() {
  const { can } = useAuth();
  const toast = useToast();
  const { filters: f, setFilter } = useUrlFilters({ tab: 'movimientos', q: '', type: '', from: '', to: '', page: '1' });
  const [moving, setMoving] = useState(false);
  const params = { q: f.q, type: f.type, from: f.from, to: f.to, page: f.page, pageSize: 50 };
  const list = useQuery({ queryKey: ['movements', params], queryFn: () => api.get<Paged<Movement>>('/inventory/movements', params) });
  return (
    <>
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
        <SearchInput className="lg:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Producto, código o documento…" />
        <Select value={f.type} onChange={(e) => setFilter({ type: e.target.value })} placeholder="Todos los tipos" options={options(MOVEMENT_TYPE)} />
        <input type="date" className="input" value={f.from} onChange={(e) => setFilter({ from: e.target.value })} aria-label="Desde" />
        <input type="date" className="input" value={f.to} onChange={(e) => setFilter({ to: e.target.value })} aria-label="Hasta" />
      </div>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        <Button icon={<FileSpreadsheet className="size-4" />} onClick={() => download('/inventory/movements', { ...params, export: 'xlsx' }).catch(toast.error)}>
          Excel
        </Button>
        <Button icon={<Download className="size-4" />} onClick={() => download('/inventory/movements', { ...params, export: 'csv' }).catch(toast.error)}>
          CSV
        </Button>
        {can('inventory.movements') && (
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setMoving(true)}>
            Nuevo movimiento
          </Button>
        )}
      </div>
      <div className="card">
        {list.isError ? <ErrorState error={list.error} retry={list.refetch} /> : <MovementsTable rows={list.data?.items} loading={list.isLoading} showProduct />}
        {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
      {moving && <MovementModal onClose={() => setMoving(false)} />}
    </>
  );
}

// ───────────────────────── Proveedores ─────────────────────────

function SuppliersTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const [q, setQ] = useState('');
  const [active, setActive] = useState('true');
  const [editing, setEditing] = useState<Supplier | null | 'new'>(null);
  const list = useQuery({ queryKey: ['suppliers', { q, active }], queryFn: () => api.get<Paged<Supplier>>('/inventory/suppliers', { q, active, pageSize: 500 }) });
  const remove = useAction((id: string) => api.del<{ deleted?: boolean }>(`/inventory/suppliers/${id}`), {
    success: (r) => (r.deleted ? 'Proveedor eliminado' : 'Proveedor desactivado (tiene productos o pedidos asociados)'),
    invalidate: [['suppliers']],
  });
  return (
    <>
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-3">
        <SearchInput className="sm:col-span-2" value={q} onChange={setQ} placeholder="Nombre, NIF o correo…" />
        <Select
          value={active}
          onChange={(e) => setActive(e.target.value)}
          options={[
            { value: 'true', label: 'Activos' },
            { value: 'false', label: 'Inactivos' },
            { value: 'all', label: 'Todos' },
          ]}
        />
      </div>
      {can('suppliers.manage') && (
        <div className="mb-3 flex justify-end">
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
            Nuevo proveedor
          </Button>
        </div>
      )}
      <div className="card">
        <DataTable
          rows={list.data?.items}
          loading={list.isLoading}
          rowKey={(s) => s.id}
          onRowClick={can('suppliers.manage') ? (s) => setEditing(s) : undefined}
          empty={<EmptyState title="Sin proveedores" icon={<Truck className="size-6" />} />}
          columns={[
            { header: 'Proveedor', cell: (s) => <><span className="font-medium">{s.name}</span>{!s.active && <Badge className="ml-2">Inactivo</Badge>}<span className="block text-xs text-slate-500">{s.taxId}</span></> },
            { header: 'Contacto', cell: (s) => <>{s.contactPerson ?? '—'}<span className="block text-xs text-slate-500">{[s.phone, s.email].filter(Boolean).join(' · ')}</span></> },
            { header: 'Condiciones', cell: (s) => <span className="text-xs">{s.paymentTerms ?? '—'}</span> },
            { header: 'Productos', align: 'right', cell: (s) => s._count?.products ?? 0 },
            { header: 'Pedidos', align: 'right', cell: (s) => s._count?.partRequests ?? 0 },
            {
              header: '',
              align: 'right',
              cell: (s) =>
                can('suppliers.manage') &&
                s.active && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async (e) => {
                      e.stopPropagation();
                      const r = await confirm({ title: 'Eliminar proveedor', message: `Si ${s.name} tiene productos, movimientos o pedidos se desactivará en lugar de eliminarse.`, confirmLabel: 'Continuar', danger: true });
                      if (r.confirmed) remove.mutate(s.id);
                    }}
                  >
                    Eliminar
                  </Button>
                ),
            },
          ]}
        />
      </div>
      {editing && <SupplierFormModal supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function SupplierFormModal({ supplier, onClose }: { supplier: Supplier | null; onClose: () => void }) {
  const [v, setV] = useState({
    name: supplier?.name ?? '',
    taxId: supplier?.taxId ?? '',
    contactPerson: supplier?.contactPerson ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
    website: supplier?.website ?? '',
    paymentTerms: supplier?.paymentTerms ?? '',
    notes: supplier?.notes ?? '',
    active: supplier?.active ?? true,
  });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const save = useAction(() => (supplier ? api.patch(`/inventory/suppliers/${supplier.id}`, clean(v)) : api.post('/inventory/suppliers', clean(v))), {
    success: supplier ? 'Proveedor actualizado' : 'Proveedor creado',
    invalidate: [['suppliers']],
    onSuccess: onClose,
  });
  const e = save.fieldErrors;
  return (
    <Modal
      open
      onClose={onClose}
      title={supplier ? supplier.name : 'Nuevo proveedor'}
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Nombre o razón social" required value={v.name} onChange={(x) => set({ name: x.target.value })} error={e.name} />
        <Input label="NIF/CIF" value={v.taxId} onChange={(x) => set({ taxId: x.target.value })} error={e.taxId} />
        <Input label="Persona de contacto" value={v.contactPerson} onChange={(x) => set({ contactPerson: x.target.value })} />
        <Input label="Teléfono" value={v.phone} onChange={(x) => set({ phone: x.target.value })} />
        <Input label="Correo electrónico" type="email" value={v.email} onChange={(x) => set({ email: x.target.value })} error={e.email} />
        <Input label="Web" value={v.website} onChange={(x) => set({ website: x.target.value })} />
        <Input wrapperClassName="sm:col-span-2" label="Dirección" value={v.address} onChange={(x) => set({ address: x.target.value })} />
        <Input wrapperClassName="sm:col-span-2" label="Condiciones de pago / entrega" value={v.paymentTerms} onChange={(x) => set({ paymentTerms: x.target.value })} />
        <Textarea wrapperClassName="sm:col-span-2" label="Notas" rows={2} value={v.notes} onChange={(x) => set({ notes: x.target.value })} />
        {supplier && <Checkbox label="Activo" checked={v.active} onChange={(x) => set({ active: x.target.checked })} />}
      </div>
    </Modal>
  );
}

// ───────────────────────── Solicitudes de repuestos ─────────────────────────

function PartRequestsTab() {
  const { can } = useAuth();
  const [status, setStatus] = useState('abiertas');
  const [managing, setManaging] = useState<PartRequest | null>(null);
  const list = useQuery({ queryKey: ['part-requests', status], queryFn: () => api.get<PartRequest[]>('/workshop/part-requests', { status }) });
  const manage = can('partRequests.manage');
  return (
    <>
      <div className="card mb-4 flex flex-wrap items-center gap-3 p-3">
        <Select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="w-72"
          options={[{ value: 'abiertas', label: 'Abiertas (solicitadas y pedidas)' }, ...options(PART_REQUEST_STATUS)]}
        />
        <p className="text-sm text-slate-500">Los técnicos solicitan repuestos desde la reparación. Al marcar una solicitud como recibida se da entrada al stock del producto vinculado.</p>
      </div>
      <div className="card">
        {list.isError ? (
          <ErrorState error={list.error} retry={list.refetch} />
        ) : (
          <DataTable
            rows={list.data}
            loading={list.isLoading}
            rowKey={(r) => r.id}
            onRowClick={manage ? (r) => !['RECIBIDO', 'CANCELADO'].includes(r.status) && setManaging(r) : undefined}
            empty={<EmptyState title="No hay solicitudes" />}
            columns={[
              { header: 'Fecha', cell: (r) => fmtDate(r.createdAt) },
              {
                header: 'Reparación',
                cell: (r) => (
                  <Link className="link" to={`/tickets/${r.ticket.id}?tab=trabajo`} onClick={(e) => e.stopPropagation()}>
                    {r.ticket.number}
                  </Link>
                ),
              },
              { header: 'Repuesto', cell: (r) => <><span className="font-medium">{r.quantity} × {r.description}</span>{r.notes && <span className="block text-xs text-slate-500">{r.notes}</span>}</> },
              { header: 'Producto', cell: (r) => (r.product ? <span className="text-xs">{r.product.code} · stock {r.product.stock}</span> : <span className="text-xs text-slate-400">Sin vincular</span>) },
              { header: 'Proveedor', cell: (r) => r.supplier?.name ?? '—' },
              { header: 'Solicita', cell: (r) => r.requestedBy.name },
              { header: 'Previsto', cell: (r) => fmtDate(r.expectedAt) },
              { header: 'Estado', cell: (r) => <Badge tone={PART_REQUEST_TONE[r.status]}>{PART_REQUEST_STATUS[r.status]}</Badge> },
            ]}
          />
        )}
      </div>
      {managing && <ManagePartRequestModal pr={managing} onClose={() => setManaging(null)} />}
    </>
  );
}

function ManagePartRequestModal({ pr, onClose }: { pr: PartRequest; onClose: () => void }) {
  const suppliers = useSuppliers();
  const [product, setProduct] = useState<Pick<Product, 'id' | 'code' | 'name'> & { serialTracked?: boolean; purchasePrice?: number } | null>(pr.product);
  const [v, setV] = useState({ status: pr.status === 'SOLICITADO' ? 'PEDIDO' : 'RECIBIDO', supplierId: pr.supplier?.id ?? '', expectedAt: toInputDate(pr.expectedAt), notes: pr.notes ?? '', unitCost: '', documentRef: '', serials: '' });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  // Al recibir se necesita saber si el producto vinculado se controla por número de serie.
  const full = useQuery({ queryKey: ['product', product?.id], queryFn: () => api.get<Product>(`/inventory/products/${product!.id}`), enabled: Boolean(product?.id) });
  useEffect(() => {
    if (full.data && v.unitCost === '') set({ unitCost: String(full.data.purchasePrice) });
  }, [full.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const receiving = v.status === 'RECIBIDO';
  const save = useAction(
    () =>
      api.patch(`/workshop/part-requests/${pr.id}`, {
        status: v.status,
        supplierId: v.supplierId || null,
        productId: product?.id ?? null,
        expectedAt: v.expectedAt || null,
        notes: v.notes || null,
        ...(receiving && product ? { unitCost: v.unitCost === '' ? undefined : Number(v.unitCost.replace(',', '.')), documentRef: v.documentRef || null, serials: full.data?.serialTracked ? splitSerials(v.serials) : undefined } : {}),
      }),
    { success: 'Solicitud actualizada', invalidate: [['part-requests'], ['products'], ['product'], ['inventory-summary'], ['ticket']], onSuccess: onClose },
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={`Solicitud · ${pr.ticket.number}`}
      footer={
        <>
          <Button onClick={onClose}>Cerrar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <p className="text-sm sm:col-span-2">
          <strong>
            {pr.quantity} × {pr.description}
          </strong>{' '}
          · solicitado por {pr.requestedBy.name} el {fmtDate(pr.createdAt)}
        </p>
        <Select
          label="Estado"
          value={v.status}
          onChange={(e) => set({ status: e.target.value })}
          options={[
            { value: 'SOLICITADO', label: 'Solicitado (pendiente de pedir)' },
            { value: 'PEDIDO', label: 'Pedido al proveedor' },
            { value: 'RECIBIDO', label: 'Recibido' },
            { value: 'CANCELADO', label: 'Cancelado' },
          ]}
        />
        <Select label="Proveedor" value={v.supplierId} onChange={(e) => set({ supplierId: e.target.value })} placeholder="Sin proveedor" options={(suppliers.data?.items ?? []).map((s) => ({ value: s.id, label: s.name }))} />
        <Input label="Fecha prevista de llegada" type="date" value={v.expectedAt} onChange={(e) => set({ expectedAt: e.target.value })} />
        <div className="sm:col-span-2">
          <ProductPicker label="Producto del inventario (para dar entrada al recibir)" value={product} onChange={setProduct} />
        </div>
        {receiving && product && (
          <>
            <Input label="Coste unitario (€)" inputMode="decimal" value={v.unitCost} onChange={(e) => set({ unitCost: e.target.value })} />
            <Input label="Albarán / factura proveedor" value={v.documentRef} onChange={(e) => set({ documentRef: e.target.value })} />
            {full.data?.serialTracked && (
              <Textarea wrapperClassName="sm:col-span-2" label={`Números de serie recibidos (${splitSerials(v.serials).length}/${pr.quantity})`} rows={3} hint="Uno por línea" value={v.serials} onChange={(e) => set({ serials: e.target.value })} />
            )}
            <Alert tone="green" className="sm:col-span-2">
              Se registrará una entrada de {pr.quantity} unidad(es) en el stock de {product.code}. El técnico podrá consumirla desde la reparación.
            </Alert>
          </>
        )}
        {receiving && !product && (
          <Alert tone="blue" className="sm:col-span-2">
            Sin producto vinculado: se marcará como recibido sin movimiento de stock. El técnico podrá añadirlo como material libre en la reparación.
          </Alert>
        )}
        <Textarea wrapperClassName="sm:col-span-2" label="Notas" rows={2} value={v.notes} onChange={(e) => set({ notes: e.target.value })} />
      </div>
    </Modal>
  );
}

