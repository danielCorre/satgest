import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Package, Plus, Trash } from 'lucide-react';
import { useState } from 'react';
import { api, type Paged } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { LINE_TYPE } from '@/lib/labels';
import { useTaxRates } from '@/lib/queries';
import { Button, IconButton, Input, Modal } from './ui';

export interface LineDraft {
  key: string;
  type: string;
  productId: string | null;
  description: string;
  quantity: string;
  unitPrice: string;
  discountPct: string;
  taxRate: string;
}

let seq = 0;
export const newLine = (taxRate: number, patch: Partial<LineDraft> = {}): LineDraft => ({
  key: `n${++seq}`,
  type: 'MANO_OBRA',
  productId: null,
  description: '',
  quantity: '1',
  unitPrice: '0',
  discountPct: '0',
  taxRate: String(taxRate),
  ...patch,
});

export const toDraft = (l: { type: string; productId: string | null; description: string; quantity: number; unitPrice: number; discountPct: number; taxRate: number }): LineDraft => ({
  key: `l${++seq}`,
  type: l.type,
  productId: l.productId,
  description: l.description,
  quantity: String(l.quantity),
  unitPrice: String(l.unitPrice),
  discountPct: String(l.discountPct),
  taxRate: String(l.taxRate),
});

export const toPayload = (lines: LineDraft[]) =>
  lines.map((l) => ({
    type: l.type,
    productId: l.productId,
    description: l.description.trim(),
    quantity: Number(l.quantity.replace(',', '.')),
    unitPrice: Number(l.unitPrice.replace(',', '.')),
    discountPct: Number(l.discountPct.replace(',', '.') || 0),
    taxRate: Number(l.taxRate),
  }));

// Mismo algoritmo que la API (céntimos, redondeo «half away from zero»): solo para previsualizar.
const r2 = (n: number) => Math.sign(n) * Math.round(Math.abs(n) * 100 + Number.EPSILON) / 100;
export function previewTotals(lines: LineDraft[], globalDiscountPct: number) {
  const p = toPayload(lines);
  let subtotal = 0;
  let lineDiscounts = 0;
  const bases = p.map((l) => {
    const gross = r2(l.quantity * l.unitPrice);
    const disc = r2((gross * (l.discountPct || 0)) / 100);
    subtotal += gross;
    lineDiscounts += disc;
    return { base: r2(gross - disc), rate: l.taxRate };
  });
  const g = (globalDiscountPct || 0) / 100;
  const byRate = new Map<number, number>();
  let globalDisc = 0;
  for (const b of bases) {
    const d = r2(b.base * g);
    globalDisc += d;
    byRate.set(b.rate, r2((byRate.get(b.rate) ?? 0) + b.base - d));
  }
  let taxBase = 0;
  let taxTotal = 0;
  const breakdown = [...byRate.entries()].sort((a, b) => b[0] - a[0]).map(([rate, base]) => {
    const tax = r2((base * rate) / 100);
    taxBase += base;
    taxTotal += tax;
    return { rate, base, tax };
  });
  return {
    subtotal: r2(subtotal),
    discount: r2(lineDiscounts + globalDisc),
    taxBase: r2(taxBase),
    taxTotal: r2(taxTotal),
    total: r2(taxBase + taxTotal),
    breakdown,
    lineBases: bases.map((b) => b.base),
  };
}

interface ProductHit {
  id: string;
  code: string;
  name: string;
  stock: number;
  salePrice: number;
  taxRate: number;
}

export function LinesEditor({ lines, onChange, readOnly, defaultTax }: { lines: LineDraft[]; onChange: (l: LineDraft[]) => void; readOnly?: boolean; defaultTax: number }) {
  const taxes = useTaxRates();
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState('');
  const products = useQuery({ queryKey: ['products', 'picker', q], queryFn: () => api.get<Paged<ProductHit>>('/inventory/products', { q, pageSize: 10 }), enabled: picking && q.length >= 2 });
  const totals = previewTotals(lines, 0);
  const set = (i: number, patch: Partial<LineDraft>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const move = (i: number, d: number) => {
    const n = [...lines];
    const [x] = n.splice(i, 1);
    n.splice(i + d, 0, x!);
    onChange(n);
  };
  const taxOptions = (taxes.data ?? []).filter((t) => t.active).map((t) => String(t.rate));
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
              <th className="th w-24 text-right">IVA %</th>
              <th className="th w-28 text-right">Base</th>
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
                <td className="px-1 py-1">
                  <select className={`${cellInput} text-right`} value={l.taxRate} disabled={readOnly} onChange={(e) => set(i, { taxRate: e.target.value })} aria-label="IVA">
                    {[...new Set([...taxOptions, l.taxRate])].map((r) => (
                      <option key={r} value={r}>
                        {r} %
                      </option>
                    ))}
                  </select>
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
                <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                  Sin conceptos. Añada líneas de mano de obra, repuestos, desplazamientos o servicios.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!readOnly && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" icon={<Plus className="size-4" />} onClick={() => onChange([...lines, newLine(defaultTax)])}>
            Añadir línea
          </Button>
          <Button size="sm" icon={<Package className="size-4" />} onClick={() => setPicking(true)}>
            Añadir producto del inventario
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onChange([...lines, newLine(defaultTax, { type: 'DESPLAZAMIENTO', description: 'Desplazamiento' })])}>
            + Desplazamiento
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onChange([...lines, newLine(defaultTax, { type: 'OTRO', description: 'Descuento', quantity: '-1' })])}>
            + Línea de descuento
          </Button>
        </div>
      )}
      <Modal open={picking} onClose={() => setPicking(false)} title="Añadir producto">
        <Input placeholder="Buscar por nombre, código o referencia…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
        <ul className="mt-2 max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
          {products.data?.items.map((p) => (
            <li key={p.id}>
              <button
                className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-action-50"
                onClick={() => {
                  onChange([...lines, newLine(defaultTax, { type: 'REPUESTO', productId: p.id, description: p.name, unitPrice: String(p.salePrice), taxRate: String(p.taxRate) })]);
                  setPicking(false);
                  setQ('');
                }}
              >
                <span>
                  <span className="font-mono text-xs text-slate-500">{p.code}</span> {p.name}
                </span>
                <span className="text-xs text-slate-500">
                  {fmtMoney(p.salePrice)} · stock {p.stock}
                </span>
              </button>
            </li>
          ))}
          {q.length < 2 && <li className="px-3 py-2 text-sm text-slate-400">Escriba al menos 2 caracteres</li>}
        </ul>
      </Modal>
    </div>
  );
}

export function TotalsBox({ totals }: { totals: ReturnType<typeof previewTotals> }) {
  return (
    <div className="ml-auto w-full max-w-sm space-y-1 text-sm">
      <Row label="Subtotal" value={fmtMoney(totals.subtotal)} />
      {totals.discount !== 0 && <Row label="Descuentos" value={`−${fmtMoney(totals.discount)}`} />}
      {totals.breakdown.map((b) => (
        <Row key={b.rate} label={`Base ${b.rate} % · IVA`} value={`${fmtMoney(b.base)} · ${fmtMoney(b.tax)}`} />
      ))}
      <Row label="Base imponible" value={fmtMoney(totals.taxBase)} />
      <Row label="Total IVA" value={fmtMoney(totals.taxTotal)} />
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
