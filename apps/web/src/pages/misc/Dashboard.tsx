import { useQuery } from '@tanstack/react-query';
import { CircleCheck, Clock, Euro, Hourglass, PackageOpen, ScanSearch, ShieldCheck, Table2, TriangleExclamationPoint, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge, Card, ErrorState, Input, Loading, PageHeader, Select, StatCard } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDate, fmtMinutes, fmtMoney, fmtNumber, toInputDate } from '@/lib/format';
import { INCIDENT, PRIORITY, PRIORITY_TONE, TICKET_STATUS, TICKET_STATUS_TONE, type Priority, type TicketStatus } from '@/lib/labels';
import { toOptions, useBranches, useTechnicians } from '@/lib/queries';

// Paleta de gráficos (slots categóricos validados para daltonismo en fondo blanco).
const C = { s1: '#257de0', s2: '#f47230', grid: '#e7e7e7', axis: '#c2c2c2', ink2: '#666666' };

interface Stats {
  kpis: { openTickets: number; pendingDiagnosis: number; inProgress: number; waitingParts: number; pendingPickup: number; pendingQc: number; overdue: number; quotesPending: number };
  periodStats: { created: number; repaired: number; delivered: number; newClients: number; avgRepairDays: number | null; successRate: number | null; closed: number };
  byStatus: { status: TicketStatus; count: number }[];
  byPriority: { priority: string; count: number }[];
  byCategory: { name: string; count: number }[];
  byIncident: { type: string; count: number }[];
  monthly: { month: string; created: number; delivered: number }[];
  technicians: { id: string; name: string; open: number; repaired: number; minutes: number }[];
  financial: null | {
    billingTotal: number;
    billingBase: number;
    billingPaid: number;
    invoices: number;
    pendingCollection: number;
    overdueCollection: number;
    quotesPendingAmount: number;
    monthly: { month: string; total: number; base: number }[];
    revenueByTech: { id: string | null; name: string; base: number; invoices: number }[];
  };
}

interface WorkItem {
  id: string;
  number: string;
  status: TicketStatus;
  priority: Priority;
  estimatedDate: string | null;
  receivedAt: string;
  client: { name: string };
  device: { brand: string | null; model: string | null };
  assignedTech: { name: string } | null;
}

const monthFmt = new Intl.DateTimeFormat('es-ES', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const monthLabel = (iso: string) => monthFmt.format(new Date(iso)).replace('.', '');

export function DashboardPage() {
  const { can, user } = useAuth();
  const navigate = useNavigate();
  const techs = useTechnicians();
  const branches = useBranches();
  const now = new Date();
  const [f, setF] = useState({ from: toInputDate(new Date(now.getFullYear(), now.getMonth(), 1)), to: toInputDate(now), techId: '', branchId: '' });
  const stats = useQuery({ queryKey: ['dashboard', f], queryFn: () => api.get<Stats>('/dashboard', f) });
  const work = useQuery({ queryKey: ['dashboard', 'worklists'], queryFn: () => api.get<Record<'overdue' | 'pickup' | 'critical' | 'unassigned', WorkItem[]>>('/dashboard/worklists'), refetchInterval: 120_000 });
  const s = stats.data;
  const fin = s?.financial;

  return (
    <>
      <PageHeader title={`Hola, ${user?.name.split(' ')[0] ?? ''}`} subtitle="Situación del servicio técnico" />
      <div className="card mb-4 grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-5">
        <Input label="Periodo desde" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <Input label="Hasta" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        {can('tickets.viewAll') && <Select label="Técnico" value={f.techId} onChange={(e) => setF({ ...f, techId: e.target.value })} placeholder="Todos" options={toOptions(techs.data)} />}
        {(branches.data?.length ?? 0) > 1 && <Select label="Sucursal" value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })} placeholder="Todas" options={toOptions(branches.data)} />}
      </div>

      {stats.isLoading && <Loading />}
      {stats.isError && <ErrorState error={stats.error} retry={stats.refetch} />}
      {s && (
        <>
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Situación actual</h2>
          <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Reparaciones abiertas" value={s.kpis.openTickets} icon={<Wrench className="size-5" />} tone="navy" onClick={() => navigate('/tickets')} />
            <StatCard label="Pendientes de diagnóstico" value={s.kpis.pendingDiagnosis} icon={<ScanSearch className="size-5" />} tone={s.kpis.pendingDiagnosis ? 'orange' : 'gray'} onClick={() => navigate('/tickets?status=RECIBIDO,PENDIENTE_DIAGNOSTICO')} />
            <StatCard label="En diagnóstico o reparación" value={s.kpis.inProgress} icon={<Wrench className="size-5" />} onClick={() => navigate('/tickets?status=EN_DIAGNOSTICO,PRESUPUESTO_APROBADO,EN_REPARACION,EN_PRUEBAS')} />
            <StatCard label="Esperando repuestos" value={s.kpis.waitingParts} icon={<PackageOpen className="size-5" />} tone={s.kpis.waitingParts ? 'orange' : 'gray'} onClick={() => navigate('/tickets?status=PENDIENTE_REPUESTOS')} />
            <StatCard label="Listas para recoger" value={s.kpis.pendingPickup} icon={<CircleCheck className="size-5" />} tone="green" onClick={() => navigate('/tickets?status=PENDIENTE_RECOGIDA')} />
            <StatCard label="Reparadas por verificar" value={s.kpis.pendingQc} hint="Control de calidad / aviso al cliente" icon={<ShieldCheck className="size-5" />} tone={s.kpis.pendingQc ? 'orange' : 'gray'} onClick={() => navigate('/tickets?status=REPARADO')} />
            <StatCard label="Con retraso" value={s.kpis.overdue} icon={<TriangleExclamationPoint className="size-5" />} tone={s.kpis.overdue ? 'red' : 'green'} onClick={() => navigate('/tickets?overdue=true')} />
            <StatCard label="Presupuestos sin respuesta" value={s.kpis.quotesPending} icon={<Hourglass className="size-5" />} tone={s.kpis.quotesPending ? 'orange' : 'gray'} onClick={() => can('quotes.view') && navigate('/presupuestos?status=ENVIADO,PENDIENTE_APROBACION')} />
          </div>

          <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">
            Periodo {fmtDate(f.from)} – {fmtDate(f.to)}
          </h2>
          <div className="mb-6 grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <StatCard label="Recibidas" value={s.periodStats.created} />
            <StatCard label="Reparadas" value={s.periodStats.repaired} tone="green" />
            <StatCard label="Entregadas" value={s.periodStats.delivered} />
            <StatCard label="Clientes nuevos" value={s.periodStats.newClients} />
            <StatCard label="Tiempo medio" value={s.periodStats.avgRepairDays != null ? `${fmtNumber(s.periodStats.avgRepairDays, 1)} d` : '—'} hint="Entrada → finalización" icon={<Clock className="size-5" />} tone="gray" />
            <StatCard label="Éxito de reparación" value={s.periodStats.successRate != null ? `${fmtNumber(s.periodStats.successRate * 100, 0)} %` : '—'} hint={`${s.periodStats.closed} cerradas`} tone="gray" />
          </div>

          {fin && (
            <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Facturado en el periodo (base)" value={fmtMoney(fin.billingBase)} hint={`${fin.invoices} facturas · ${fmtMoney(fin.billingTotal)} con IVA`} icon={<Euro className="size-5" />} tone="navy" onClick={() => navigate(`/facturas?from=${f.from}&to=${f.to}`)} />
              <StatCard label="Cobrado del periodo" value={fmtMoney(fin.billingPaid)} tone="green" />
              <StatCard label="Pendiente de cobro" value={fmtMoney(fin.pendingCollection)} hint={fin.overdueCollection ? `${fmtMoney(fin.overdueCollection)} vencido` : 'Nada vencido'} tone={fin.overdueCollection ? 'red' : 'orange'} onClick={() => navigate('/facturas?status=EMITIDA&paymentStatus=PENDIENTE,PARCIAL')} />
              <StatCard label="Presupuestos pendientes" value={fmtMoney(fin.quotesPendingAmount)} hint="Importe enviado sin respuesta" tone="gray" />
            </div>
          )}

          <div className="mb-6 grid gap-4 xl:grid-cols-2">
            <ChartCard
              title="Reparaciones por mes"
              subtitle="Últimos 12 meses"
              table={{ head: ['Mes', 'Recibidas', 'Entregadas'], rows: s.monthly.map((m) => [monthLabel(m.month), m.created, m.delivered]) }}
            >
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={s.monthly.map((m) => ({ ...m, label: monthLabel(m.month) }))} margin={{ top: 8, right: 16, left: -16, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke={C.grid} />
                  <XAxis dataKey="label" tick={{ fill: C.ink2, fontSize: 12 }} axisLine={{ stroke: C.axis }} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: C.ink2, fontSize: 12 }} axisLine={false} tickLine={false} />
                  <Tooltip cursor={{ stroke: C.axis }} contentStyle={tooltipStyle} />
                  <Legend iconType="plainline" wrapperStyle={{ fontSize: 12, color: C.ink2 }} />
                  <Line type="monotone" dataKey="created" name="Recibidas" stroke={C.s1} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} activeDot={{ r: 5 }} />
                  <Line type="monotone" dataKey="delivered" name="Entregadas" stroke={C.s2} strokeWidth={2} dot={{ r: 4, strokeWidth: 2, stroke: '#fff' }} activeDot={{ r: 5 }} />
                </LineChart>
              </ResponsiveContainer>
            </ChartCard>
            {fin ? (
              <ChartCard
                title="Facturación mensual"
                subtitle="Base imponible de facturas emitidas, últimos 12 meses"
                table={{ head: ['Mes', 'Base imponible', 'Total con IVA'], rows: fin.monthly.map((m) => [monthLabel(m.month), fmtMoney(m.base), fmtMoney(m.total)]) }}
              >
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={fin.monthly.map((m) => ({ ...m, label: monthLabel(m.month) }))} margin={{ top: 8, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid vertical={false} stroke={C.grid} />
                    <XAxis dataKey="label" tick={{ fill: C.ink2, fontSize: 12 }} axisLine={{ stroke: C.axis }} tickLine={false} />
                    <YAxis tick={{ fill: C.ink2, fontSize: 12 }} axisLine={false} tickLine={false} tickFormatter={(v: number) => `${fmtNumber(v)} €`} />
                    <Tooltip cursor={{ fill: 'rgba(37,125,224,0.06)' }} contentStyle={tooltipStyle} formatter={(v) => [fmtMoney(Number(v)), 'Base imponible']} />
                    <Bar dataKey="base" name="Base imponible" fill={C.s1} radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </ChartCard>
            ) : (
              <Card title="Reparaciones por estado">
                <HBarList items={s.byStatus.filter((b) => !['ENTREGADO', 'CANCELADO'].includes(b.status)).map((b) => ({ label: TICKET_STATUS[b.status], value: b.count, to: `/tickets?status=${b.status}` }))} />
              </Card>
            )}
          </div>

          <div className="mb-6 grid gap-4 lg:grid-cols-3">
            {fin && (
              <Card title="Abiertas por estado">
                <HBarList items={s.byStatus.filter((b) => !['ENTREGADO', 'CANCELADO'].includes(b.status)).map((b) => ({ label: TICKET_STATUS[b.status], value: b.count, to: `/tickets?status=${b.status}` }))} />
              </Card>
            )}
            <Card title="Tipo de equipo (periodo)">
              <HBarList items={s.byCategory.map((c) => ({ label: c.name, value: c.count }))} />
            </Card>
            <Card title="Tipo de incidencia (periodo)">
              <HBarList items={s.byIncident.map((c) => ({ label: INCIDENT[c.type] ?? c.type, value: c.count }))} />
            </Card>
          </div>

          {s.technicians.length > 0 && (
            <Card title="Carga de trabajo por técnico" className="mb-6" bodyClassName="p-0">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="th">Técnico</th>
                    <th className="th text-right">Abiertas asignadas</th>
                    <th className="th text-right">Reparadas (periodo)</th>
                    <th className="th text-right">Horas registradas (periodo)</th>
                    {fin && <th className="th text-right">Facturado (base, periodo)</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {s.technicians.map((t) => (
                    <tr key={t.id}>
                      <td className="td font-medium">{t.name}</td>
                      <td className="td text-right">{t.open}</td>
                      <td className="td text-right">{t.repaired}</td>
                      <td className="td text-right">{fmtMinutes(t.minutes)}</td>
                      {fin && <td className="td text-right">{fmtMoney(fin.revenueByTech.find((r) => r.id === t.id)?.base ?? 0)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}

      {work.data && (
        <div className="grid gap-4 lg:grid-cols-2">
          <WorkList title="Con retraso sobre la fecha prevista" items={work.data.overdue} empty="Ninguna reparación fuera de plazo" tone="red" showDate />
          <WorkList title="Pendientes de recoger" items={work.data.pickup} empty="No hay equipos esperando recogida" tone="green" />
          <WorkList title="Prioridad alta y crítica" items={work.data.critical} empty="Sin urgencias" tone="orange" showPriority />
          {can('tickets.assign') && <WorkList title="Sin técnico asignado" items={work.data.unassigned} empty="Todas las reparaciones tienen técnico" tone="blue" />}
        </div>
      )}
    </>
  );
}

const tooltipStyle = { borderRadius: 8, border: '1px solid rgba(11,11,11,0.10)', fontSize: 12, boxShadow: '0 4px 12px rgba(0,0,0,0.08)' };

/** Tarjeta de gráfico con vista alternativa en tabla (accesibilidad y consulta de valores exactos). */
function ChartCard({ title, subtitle, table, children }: { title: string; subtitle?: string; table: { head: string[]; rows: (string | number)[][] }; children: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card
      title={
        <span>
          {title}
          {subtitle && <span className="block text-xs font-normal text-slate-500">{subtitle}</span>}
        </span>
      }
      actions={
        <button className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>
          <Table2 className="size-3.5" /> {asTable ? 'Ver gráfico' : 'Ver tabla'}
        </button>
      }
    >
      {asTable ? (
        <div className="max-h-64 overflow-y-auto">
          <table className="min-w-full text-sm tabular-nums">
            <thead>
              <tr>
                {table.head.map((h, i) => (
                  <th key={h} className={`th ${i ? 'text-right' : ''}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {table.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j} className={`px-3 py-1.5 ${j ? 'text-right' : ''}`}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        children
      )}
    </Card>
  );
}

/** Barras horizontales sencillas (magnitud de un solo color, etiqueta y valor en texto). */
function HBarList({ items }: { items: { label: string; value: number; to?: string }[] }) {
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const max = Math.max(1, ...sorted.map((i) => i.value));
  if (!sorted.length) return <p className="text-sm text-slate-500">Sin datos en el periodo.</p>;
  return (
    <ul className="space-y-2">
      {sorted.map((i) => {
        const row = (
          <>
            <div className="mb-0.5 flex justify-between text-xs">
              <span className="truncate text-slate-700">{i.label}</span>
              <span className="font-medium text-slate-900 tabular-nums">{i.value}</span>
            </div>
            <div className="h-2 rounded-full bg-slate-100">
              <div className="h-2 rounded-full" style={{ width: `${(i.value / max) * 100}%`, background: C.s1 }} />
            </div>
          </>
        );
        return (
          <li key={i.label} title={`${i.label}: ${i.value}`}>
            {i.to ? (
              <Link to={i.to} className="block rounded hover:bg-slate-50">
                {row}
              </Link>
            ) : (
              row
            )}
          </li>
        );
      })}
    </ul>
  );
}

function WorkList({ title, items, empty, tone, showDate, showPriority }: { title: string; items: WorkItem[]; empty: string; tone: 'red' | 'green' | 'orange' | 'blue'; showDate?: boolean; showPriority?: boolean }) {
  const dot = { red: 'bg-red-500', green: 'bg-emerald-500', orange: 'bg-orange-500', blue: 'bg-action-500' }[tone];
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <span className={`size-2 rounded-full ${dot}`} /> {title}
          <span className="text-xs font-normal text-slate-400">({items.length})</span>
        </span>
      }
      bodyClassName="p-0"
    >
      {items.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-slate-400">{empty}</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((t) => (
            <li key={t.id}>
              <Link to={`/tickets/${t.id}`} className="flex items-center justify-between gap-3 px-4 py-2 hover:bg-action-50/50">
                <span className="min-w-0">
                  <span className="text-sm font-semibold text-action-700">{t.number}</span> <span className="text-sm">{t.client.name}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {[t.device.brand, t.device.model].filter(Boolean).join(' ')} · {t.assignedTech?.name ?? 'Sin técnico'}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5">
                  {showPriority ? <Badge tone={PRIORITY_TONE[t.priority]}>{PRIORITY[t.priority]}</Badge> : <Badge tone={TICKET_STATUS_TONE[t.status]}>{TICKET_STATUS[t.status]}</Badge>}
                  {showDate && t.estimatedDate && <span className="text-xs text-red-600">Previsto {fmtDate(t.estimatedDate)}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
