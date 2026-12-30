const TZ = 'Europe/Madrid';
const toDate = (d: string | Date | null | undefined) => (d ? (d instanceof Date ? d : new Date(d)) : null);

export const fmtDate = (d: string | Date | null | undefined) => {
  const x = toDate(d);
  return x ? new Intl.DateTimeFormat('es-ES', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }).format(x) : '—';
};
export const fmtDateTime = (d: string | Date | null | undefined) => {
  const x = toDate(d);
  return x
    ? new Intl.DateTimeFormat('es-ES', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(x)
    : '—';
};
export const fmtTime = (d: string | Date | null | undefined) => {
  const x = toDate(d);
  return x ? new Intl.DateTimeFormat('es-ES', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }).format(x) : '';
};
const eur = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
export const fmtMoney = (n: number | string | null | undefined) => (n === null || n === undefined || n === '' ? '—' : eur.format(Number(n)));
export const fmtNumber = (n: number | null | undefined, digits = 0) =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat('es-ES', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n);
/** Cantidades: sin decimales sobrantes (1, 0,5, 1,25). */
export const fmtQty = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : new Intl.NumberFormat('es-ES', { maximumFractionDigits: 3 }).format(n);
export const fmtMinutes = (m: number | null | undefined) => {
  if (!m) return '0 min';
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? `${h} h${r ? ` ${r} min` : ''}` : `${r} min`;
};
export const fmtBytes = (b: number | null | undefined) => {
  if (!b) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = b;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i ? 1 : 0)} ${u[i]}`;
};

/** Fecha local (Madrid) en formato yyyy-mm-dd para <input type="date">. */
export const toInputDate = (d: string | Date | null | undefined) => {
  const x = toDate(d);
  if (!x) return '';
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(x);
  return p;
};
/** Fecha y hora local para <input type="datetime-local">. */
export const toInputDateTime = (d: string | Date | null | undefined) => {
  const x = toDate(d);
  if (!x) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
};
export const isOverdue = (d: string | Date | null | undefined) => {
  const x = toDate(d);
  return !!x && x.getTime() < Date.now();
};
export const daysBetween = (a: string | Date, b: string | Date = new Date()) =>
  Math.round(((toDate(b)?.getTime() ?? 0) - (toDate(a)?.getTime() ?? 0)) / 86_400_000);
