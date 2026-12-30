import { useQuery } from '@tanstack/react-query';
import { Boxes, FileText, Monitor, Receipt, Search, Ticket, Users } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { api } from '@/lib/api';
import { fmtMoney } from '@/lib/format';
import { QUOTE_STATUS } from '@/lib/labels';
import { Spinner } from './ui';

interface SearchResult {
  tickets: { id: string; number: string; statusLabel: string; client: { name: string }; device: { brand: string | null; model: string | null } }[];
  clients: { id: string; code: string; name: string; phone: string | null; email: string | null }[];
  devices: { id: string; brand: string | null; model: string | null; serialNumber: string | null; client: { name: string } }[];
  quotes: { id: string; number: string; status: string; total: number; client: { name: string } }[];
  invoices: { id: string; number: string | null; status: string; total: number; customerName: string }[];
  products: { id: string; code: string; name: string; stock: number }[];
}

interface Hit {
  key: string;
  to: string;
  icon: ReactNode;
  title: string;
  sub: string;
  group: string;
}

/** Buscador global (Ctrl+K): tickets, clientes, equipos, presupuestos, facturas y productos. */
export function GlobalSearch() {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    const out = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', h);
    document.addEventListener('mousedown', out);
    return () => {
      window.removeEventListener('keydown', h);
      document.removeEventListener('mousedown', out);
    };
  }, []);

  const res = useQuery({
    queryKey: ['search', debounced],
    queryFn: () => api.get<SearchResult>('/search', { q: debounced }),
    enabled: debounced.length >= 2,
    staleTime: 10_000,
  });

  const ic = 'size-4 text-slate-400';
  const d = res.data;
  const hits: Hit[] = d
    ? [
        ...d.tickets.map((t) => ({ key: `t${t.id}`, group: 'Reparaciones', to: `/tickets/${t.id}`, icon: <Ticket className={ic} />, title: `${t.number} · ${t.client.name}`, sub: `${[t.device.brand, t.device.model].filter(Boolean).join(' ')} · ${t.statusLabel}` })),
        ...d.clients.map((c) => ({ key: `c${c.id}`, group: 'Clientes', to: `/clientes/${c.id}`, icon: <Users className={ic} />, title: c.name, sub: [c.code, c.phone, c.email].filter(Boolean).join(' · ') })),
        ...d.devices.map((x) => ({ key: `d${x.id}`, group: 'Equipos', to: `/equipos/${x.id}`, icon: <Monitor className={ic} />, title: [x.brand, x.model].filter(Boolean).join(' ') || 'Equipo', sub: `${x.serialNumber ? `S/N ${x.serialNumber} · ` : ''}${x.client.name}` })),
        ...d.quotes.map((x) => ({ key: `q${x.id}`, group: 'Presupuestos', to: `/presupuestos/${x.id}`, icon: <FileText className={ic} />, title: `${x.number} · ${x.client.name}`, sub: `${QUOTE_STATUS[x.status]} · ${fmtMoney(x.total)}` })),
        ...d.invoices.map((x) => ({ key: `i${x.id}`, group: 'Facturas', to: `/facturas/${x.id}`, icon: <Receipt className={ic} />, title: `${x.number ?? 'Borrador'} · ${x.customerName}`, sub: fmtMoney(x.total) })),
        ...d.products.map((x) => ({ key: `p${x.id}`, group: 'Inventario', to: `/inventario/productos/${x.id}`, icon: <Boxes className={ic} />, title: `${x.code} · ${x.name}`, sub: `Stock: ${x.stock}` })),
      ]
    : [];

  const go = (h: Hit) => {
    setOpen(false);
    setQ('');
    navigate(h.to);
  };

  return (
    <div className="relative w-full max-w-xl" ref={boxRef}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
      <input
        ref={inputRef}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, hits.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter' && hits[active]) {
            go(hits[active]);
          } else if (e.key === 'Escape') {
            setOpen(false);
            inputRef.current?.blur();
          }
        }}
        type="search"
        placeholder="Buscar ticket, cliente, teléfono, NIF, nº de serie…"
        className="h-9 w-full rounded-md border border-slate-200 bg-slate-50 pr-14 pl-9 text-sm focus:border-action-500 focus:bg-white focus:ring-2 focus:ring-action-100 focus:outline-none"
        aria-label="Búsqueda global"
      />
      <kbd className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border border-slate-200 bg-white px-1.5 text-[10px] text-slate-400 sm:block">Ctrl K</kbd>
      {open && debounced.length >= 2 && (
        <div className="absolute z-50 mt-1 max-h-[70vh] w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-xl">
          {res.isLoading ? (
            <div className="flex items-center gap-2 p-4 text-slate-500">
              <Spinner className="size-4" /> Buscando…
            </div>
          ) : hits.length === 0 ? (
            <p className="p-4 text-sm text-slate-500">Sin resultados para «{debounced}»</p>
          ) : (
            hits.map((h, i) => (
              <div key={h.key}>
                {(i === 0 || hits[i - 1]!.group !== h.group) && <p className="bg-slate-50 px-3 py-1 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">{h.group}</p>}
                <button
                  onMouseEnter={() => setActive(i)}
                  onClick={() => go(h)}
                  className={`flex w-full items-center gap-2.5 px-3 py-2 text-left ${i === active ? 'bg-action-50' : ''}`}
                >
                  {h.icon}
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-slate-800">{h.title}</span>
                    <span className="block truncate text-xs text-slate-500">{h.sub}</span>
                  </span>
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
