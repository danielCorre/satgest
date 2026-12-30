/**
 * Cálculo de importes en céntimos enteros (sin errores de coma flotante).
 * - Descuento por línea y descuento global (%).
 * - Base por línea redondeada al céntimo, IVA calculado por tipo sobre la suma de bases
 *   (criterio habitual para el desglose por tipo impositivo en factura).
 */

export interface LineInput {
  quantity: number;
  unitPrice: number;
  discountPct?: number;
  taxRate: number;
}

export interface TaxBreakdown {
  rate: number;
  base: number;
  tax: number;
}

export interface Totals {
  lines: { lineBase: number }[];
  subtotal: number;
  discountTotal: number;
  taxBase: number;
  taxTotal: number;
  total: number;
  breakdown: TaxBreakdown[];
}

/** División entera con redondeo "half away from zero". */
function divRound(n: number, d: number): number {
  const sign = n < 0 ? -1 : 1;
  return sign * Math.floor((2 * Math.abs(n) + d) / (2 * d));
}

export const toCents = (v: number) => Math.round(v * 100);
export const fromCents = (c: number) => c / 100;
export const round2 = (v: number) => fromCents(toCents(v));

export function calculateTotals(lines: LineInput[], globalDiscountPct = 0): Totals {
  const g100 = Math.round(globalDiscountPct * 100);
  let subtotal = 0;
  let discountTotal = 0;
  const byRate = new Map<number, number>();
  const out: { lineBase: number }[] = [];

  for (const l of lines) {
    const q100 = Math.round(l.quantity * 100);
    const p100 = Math.round(l.unitPrice * 100);
    const d100 = Math.round((l.discountPct ?? 0) * 100);
    const gross = divRound(q100 * p100, 100);
    const lineDisc = divRound(gross * d100, 10000);
    const lineBase = gross - lineDisc;
    const globalDisc = divRound(lineBase * g100, 10000);
    const net = lineBase - globalDisc;
    subtotal += gross;
    discountTotal += lineDisc + globalDisc;
    const rate100 = Math.round(l.taxRate * 100);
    byRate.set(rate100, (byRate.get(rate100) ?? 0) + net);
    out.push({ lineBase: fromCents(lineBase) });
  }

  const breakdown: TaxBreakdown[] = [];
  let taxBase = 0;
  let taxTotal = 0;
  for (const [rate100, base] of [...byRate.entries()].sort((a, b) => b[0] - a[0])) {
    const tax = divRound(base * rate100, 10000);
    taxBase += base;
    taxTotal += tax;
    breakdown.push({ rate: rate100 / 100, base: fromCents(base), tax: fromCents(tax) });
  }

  return {
    lines: out,
    subtotal: fromCents(subtotal),
    discountTotal: fromCents(discountTotal),
    taxBase: fromCents(taxBase),
    taxTotal: fromCents(taxTotal),
    total: fromCents(taxBase + taxTotal),
    breakdown,
  };
}

export function formatEUR(value: number | { toNumber(): number } | null | undefined): string {
  const n = value == null ? 0 : typeof value === 'number' ? value : value.toNumber();
  return new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(n);
}
