import { ChartColumn, FileSpreadsheet, FileText, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useToast } from '@/components/feedback';
import { Button, Card, Input, PageHeader, Select } from '@/components/ui';
import { download, type Query } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { toInputDate } from '@/lib/format';
import { toOptions, useBranches, useTechnicians } from '@/lib/queries';

const firstOfMonth = () => {
  const d = new Date();
  return toInputDate(new Date(d.getFullYear(), d.getMonth(), 1));
};

export function ReportsPage() {
  const { can } = useAuth();
  const toast = useToast();
  const techs = useTechnicians();
  const branches = useBranches();
  const [p, setP] = useState({ from: firstOfMonth(), to: toInputDate(new Date()), techId: '', branchId: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, path: string, params: Query, open = false) => {
    setBusy(key);
    try {
      await download(path, params, open);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(null);
    }
  };
  const period = { from: p.from, to: p.to, techId: p.techId, branchId: p.branchId };
  const presets: [string, () => { from: string; to: string }][] = [
    ['Este mes', () => ({ from: firstOfMonth(), to: toInputDate(new Date()) })],
    [
      'Mes anterior',
      () => {
        const d = new Date();
        return { from: toInputDate(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: toInputDate(new Date(d.getFullYear(), d.getMonth(), 0)) };
      },
    ],
    [
      'Trimestre actual',
      () => {
        const d = new Date();
        return { from: toInputDate(new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1)), to: toInputDate(d) };
      },
    ],
    ['Año en curso', () => ({ from: toInputDate(new Date(new Date().getFullYear(), 0, 1)), to: toInputDate(new Date()) })],
  ];

  return (
    <>
      <PageHeader title="Informes" subtitle="Informes de actividad del servicio técnico en PDF y exportaciones para hoja de cálculo" />
      <Card title="Periodo y filtros" className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input label="Desde" type="date" value={p.from} onChange={(e) => setP({ ...p, from: e.target.value })} />
          <Input label="Hasta" type="date" value={p.to} onChange={(e) => setP({ ...p, to: e.target.value })} />
          {can('tickets.viewAll') && <Select label="Técnico" value={p.techId} onChange={(e) => setP({ ...p, techId: e.target.value })} placeholder="Todos" options={toOptions(techs.data)} />}
          {(branches.data?.length ?? 0) > 1 && <Select label="Sucursal" value={p.branchId} onChange={(e) => setP({ ...p, branchId: e.target.value })} placeholder="Todas" options={toOptions(branches.data)} />}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {presets.map(([label, fn]) => (
            <Button key={label} size="sm" variant="ghost" onClick={() => setP({ ...p, ...fn() })}>
              {label}
            </Button>
          ))}
        </div>
      </Card>
      <div className="grid gap-4 md:grid-cols-2">
        {can('reports.view') && (
          <ReportCard icon={<ChartColumn className="size-5" />} title="Informe de actividad" description="Indicadores del periodo, carga por técnico, tipos de avería y listado de reparaciones recibidas.">
            <Button variant="primary" icon={<FileText className="size-4" />} loading={busy === 'activity'} onClick={() => run('activity', '/reports/activity.pdf', period, true)}>
              Generar PDF
            </Button>
          </ReportCard>
        )}
        {can('reports.view') && (
          <ReportCard icon={<Wrench className="size-5" />} title="Reparaciones cerradas" description="Detalle de reparaciones entregadas o cerradas: tiempos, horas registradas y materiales usados. Para análisis en hoja de cálculo.">
            <Button variant="primary" icon={<FileSpreadsheet className="size-4" />} loading={busy === 'repairs-x'} onClick={() => run('repairs-x', '/reports/repairs', { ...period, format: 'xlsx' })}>
              Excel
            </Button>
            <Button loading={busy === 'repairs-c'} onClick={() => run('repairs-c', '/reports/repairs', { ...period, format: 'csv' })}>
              CSV
            </Button>
          </ReportCard>
        )}
      </div>
    </>
  );
}

function ReportCard({ icon, title, description, children }: { icon: ReactNode; title: string; description: string; children: ReactNode }) {
  return (
    <div className="card flex flex-col p-4">
      <div className="mb-2 flex items-center gap-2">
        <span className="rounded-lg bg-action-50 p-2 text-action-700">{icon}</span>
        <h3 className="font-semibold">{title}</h3>
      </div>
      <p className="flex-1 text-sm text-slate-600">{description}</p>
      <div className="mt-4 flex flex-wrap gap-2">{children}</div>
    </div>
  );
}
