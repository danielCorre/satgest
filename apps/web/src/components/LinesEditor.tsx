import { ArrowDown, ArrowUp, Plus, Trash } from 'lucide-react';
import { fmtMoney } from '@/lib/format';
import { LINE_TYPE } from '@/lib/labels';
import { Button, IconButton } from './ui';

export interface LineDraft {
  key: string;
  type: string;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
}

let seq = 0;
export const newLine = (patch: Partial<LineDraft> = {}): LineDraft => ({
  key: `n${++seq}`,
  type: 'MANO_OBRA',
  description: '',
  quantity: '1',
  unitPrice: '0',
  discountPct: '0',
  ...patch,
});

export const toDraft = (l: { type: string; description: string; quantity: number; unitPrice: number; discountPct: number }): LineDraft => ({
  key: `l${++seq}`,
  type: l.type,
  description: l.description,
  quantity: String(l.quantity),
  unitPrice: String(l.unitPrice),
  discountPct: String(l.discountPct),
});

export const toPayload = (lines: LineDraft[]) =>
  lines.map((l) => ({
    type: l.type,
    description: l.description.trim(),
    quantity: Number(l.quantity.replace(',', '.')),
    unitPrice: Number(l.unitPrice.replace(',', '.')),
    discountPct: Number(l.discountPct.replace(',', '.') || 0),
  }));

// Mismo algoritmo que el cálculo de presupuestos (src/backend/core/money.ts; céntimos, redondeo «half away from zero»): solo para previsualizar.
const r2 = (n: number) => Math.sign(n) * Math.round(Math.abs(n) * 100 + Number.EPSILON) / 100;
export function previewTotals(lines: LineDraft[], globalDiscountPct: number) {
  const p = toPayload(lines);
  let subtotal = 0;
  let discount = 0;
  let total = 0;
  const g = (globalDiscountPct || 0) / 100;
  const lineBases = p.map((l) => {
    const gross = r2(l.quantity * l.unitPrice);
    const disc = r2((gross * (l.discountPct || 0)) / 100);
    const base = r2(gross - disc);
    const globalDisc = r2(base * g);
    subtotal += gross;
    discount += disc + globalDisc;
    total += base - globalDisc;
    return base;
  });
  return { subtotal: r2(subtotal), discount: r2(discount), total: r2(total), lineBases };
}

export function LinesEditor({ lines, onChange, readOnly }: { lines: LineDraft[]; onChange: (l: LineDraft[]) => void; readOnly?: boolean }) {
  const totals = previewTotals(lines, 0);
  const set = (i: number, patch: Partial<LineDraft>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const move = (i: number, d: number) => {
    const n = [...lines];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x!);
    onChange(n);
  };
  const cellInput = 'w-full rounded border border-slate-200 px-2 py-1.5 text-sm focus:border-action-500 focus:outline-none disabled:bg-transparent disabled:border-transparent';

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50">
            <tr>
              <th className="th w-36">Tipo</th>
              <th className="th">Concepto</th>
              <th className="th w-20 text-right">Cant.</th>
              <th className="th w-28 text-right">Precio</th>
              <th className="th w-20 text-right">Dto. %</th>
              <th className="th w-28 text-right">Importe</th>
              {!readOnly && <th className="th w-24" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l, i) => (
              <tr key={l.key}>
                <td className="px-1 py-1">
                  <select className={cellInput} value={l.type} disabled={readOnly} onChange={(e) => set(i, { type: e.target.value })} aria-label="Tipo de línea">
                    {Object.entries(LINE_TYPE).map(([v, lbl]) => (
                      <option key={v} value={v}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-1 py-1">
                  <input className={cellInput} value={l.description} disabled={readOnly} onChange={(e) => set(i, { description: e.target.value })} placeholder="Descripción del concepto" aria-label="Concepto" />
                </td>
                <td className="px-1 py-1">
                  <input className={`${cellInput} text-right`} inputMode="decimal" value={l.quantity} disabled={readOnly} onChange={(e) => set(i, { quantity: e.target.value })} aria-label="Cantidad" />
                </td>
                <td className="px-1 py-1">
                  <input className={`${cellInput} text-right`} inputMode="decimal" value={l.unitPrice} disabled={readOnly} onChange={(e) => set(i, { unitPrice: e.target.value })} aria-label="Precio unitario" />
                </td>
                <td className="px-1 py-1">
                  <input className={`${cellInput} text-right`} inputMode="decimal" value={l.discountPct} disabled={readOnly} onChange={(e) => set(i, { discountPct: e.target.value })} aria-label="Descuento" />
                </td>
                <td className="px-2 py-1 text-right font-medium">{fmtMoney(totals.lineBases[i])}</td>
                {!readOnly && (
                  <td className="px-1 py-1">
                    <div className="flex justify-end">
                      <IconButton label="Subir" disabled={i === 0} onClick={() => move(i, -1)}>
                        <ArrowUp className="size-3.5" />
                      </IconButton>
                      <IconButton label="Bajar" disabled={i === lines.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDown className="size-3.5" />
                      </IconButton>
                      <IconButton label="Eliminar línea" className="hover:text-red-600" onClick={() => onChange(lines.filter((_, j) => j !== i))}>
                        <Trash className="size-3.5" />
                      </IconButton>
                    </div>
                  </td>
                )}
              </tr>
            ))}
            {lines.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                  Sin conceptos. Añada líneas de mano de obra, repuestos, desplazamientos o servicios.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" icon={<Plus className="size-4" />} onClick={() => onChange([...lines, newLine()])}>
            Añadir línea
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onChange([...lines, newLine({ type: 'DESPLAZAMIENTO', description: 'Desplazamiento' })])}>
            + Desplazamiento
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onChange([...lines, newLine({ type: 'OTRO', description: 'Descuento', quantity: '-1' })])}>
            + Línea de descuento
          </Button>
        </div>
      )}
    </div>
  );
}

export function TotalsBox({ totals }: { totals: ReturnType<typeof previewTotals> }) {
  return (
    <div className="ml-auto w-full max-w-sm space-y-1 text-sm">
      <Row label="Subtotal" value={fmtMoney(totals.subtotal)} />
      {totals.discount !== 0 && <Row label="Descuentos" value={`−${fmtMoney(totals.discount)}`} />}
      <div className="mt-2 flex items-center justify-between rounded-md bg-brand-900 px-3 py-2 text-base font-semibold text-white">
        <span>Total</span>
        <span>{fmtMoney(totals.total)}</span>
      </div>
    </div>
  );
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between px-3 text-slate-600">
    <span>{label}</span>
    <span className="font-medium text-slate-800">{value}</span>
  </div>
);
