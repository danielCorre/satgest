import clsx from 'clsx';
import { ChevronLeft, ChevronRight, Inbox, LoaderCircle, Search, TriangleExclamationPoint, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import type { Tone } from '@/lib/labels';

// ───────────────────────── Botones ─────────────────────────

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'success' | 'ghost' | 'warning';
const BTN: Record<ButtonVariant, string> = {
  primary: 'bg-action-600 text-white hover:bg-action-700 border-transparent shadow-xs',
  secondary: 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50 shadow-xs',
  danger: 'bg-red-600 text-white hover:bg-red-700 border-transparent shadow-xs',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 border-transparent shadow-xs',
  warning: 'bg-orange-500 text-white hover:bg-orange-600 border-transparent shadow-xs',
  ghost: 'bg-transparent text-slate-600 border-transparent hover:bg-slate-100',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  icon,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ComponentProps<'button'> & { variant?: ButtonVariant; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode }) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={clsx(
        'inline-flex items-center justify-center gap-1.5 rounded-md border font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-2 text-sm',
        BTN[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle className={clsx('animate-spin', size === 'sm' ? 'size-3.5' : 'size-4')} /> : icon}
      {children}
    </button>
  );
}

export function IconButton({ label, className, ...rest }: ComponentProps<'button'> & { label: string }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={clsx('inline-flex size-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40', className)}
      {...rest}
    />
  );
}

// ───────────────────────── Etiquetas de color ─────────────────────────

const TONES: Record<Tone, string> = {
  gray: 'bg-slate-100 text-slate-700 ring-slate-200',
  blue: 'bg-action-50 text-action-700 ring-action-200',
  navy: 'bg-brand-900 text-white ring-brand-900',
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  orange: 'bg-orange-50 text-orange-700 ring-orange-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  teal: 'bg-teal-50 text-teal-700 ring-teal-200',
};

export function Badge({ tone = 'gray', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset', TONES[tone], className)}>
      {children}
    </span>
  );
}

// ───────────────────────── Estructura ─────────────────────────

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        {back}
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <div className="mt-0.5 text-sm text-slate-500">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className, bodyClassName }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClassName?: string }) {
  return (
    <section className={clsx('card', className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={clsx('p-4', bodyClassName)}>{children}</div>
    </section>
  );
}

export function DefinitionList({ items, cols = 2 }: { items: [ReactNode, ReactNode][]; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={clsx('grid gap-x-6 gap-y-3', cols === 1 ? 'grid-cols-1' : cols === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3')}>
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs text-slate-500">{k}</dt>
          <dd className="mt-0.5 break-words text-slate-900">{v === null || v === undefined || v === '' ? '—' : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <LoaderCircle className={clsx('animate-spin text-action-600', className ?? 'size-5')} />;
}

export function Loading({ label = 'Cargando…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-slate-500">
      <Spinner /> {label}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-8 text-center text-red-700">
      <TriangleExclamationPoint className="size-6" />
      <p className="font-medium">{error instanceof Error ? error.message : 'No se pudieron cargar los datos'}</p>
      {retry && (
        <Button size="sm" onClick={retry}>
          Reintentar
        </Button>
      )}
    </div>
  );
}

/** Estado vacío. Con `page`, el título es el encabezado principal de la página (p. ej. sin permiso, no encontrada). */
export function EmptyState({ title, description, action, icon, page }: { title: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode; page?: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <div className="text-slate-300">{icon ?? <Inbox className="size-9" />}</div>
      {page ? <h1 className="text-lg font-semibold text-slate-700">{title}</h1> : <p className="font-medium text-slate-700">{title}</p>}
      {description && <p className="max-w-md text-sm text-slate-500">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Alert({ tone = 'blue', title, children, className }: { tone?: 'blue' | 'orange' | 'red' | 'green'; title?: ReactNode; children?: ReactNode; className?: string }) {
  const cls = {
    blue: 'border-action-200 bg-action-50 text-action-700',
    orange: 'border-orange-200 bg-orange-50 text-orange-800',
    red: 'border-red-200 bg-red-50 text-red-700',
    green: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  }[tone];
  return (
    <div role={tone === 'red' ? 'alert' : undefined} className={clsx('rounded-md border px-3 py-2 text-sm', cls, className)}>
      {title && <p className="font-semibold">{title}</p>}
      {children && <div className={clsx(title && 'mt-0.5')}>{children}</div>}
    </div>
  );
}

// ───────────────────────── Formularios ─────────────────────────

export function Field({ label, error, hint, required, children, className, htmlFor }: { label?: ReactNode; error?: string; hint?: ReactNode; required?: boolean; children: ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={className}>
      {label && (
        <label className="label" htmlFor={htmlFor}>
          {label}
          {required && <span className="text-red-500"> *</span>}
        </label>
      )}
      {children}
      {error ? <p className="mt-1 text-xs text-red-600">{error}</p> : hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

type InputProps = ComponentProps<'input'> & { label?: ReactNode; error?: string; hint?: ReactNode; wrapperClassName?: string };
export function Input({ label, error, hint, required, className, wrapperClassName, id, ...rest }: InputProps) {
  const auto = useId();
  const inputId = id ?? auto;
  const input = <input id={inputId} required={required} className={clsx('input', error && 'input-error', className)} aria-invalid={!!error} {...rest} />;
  if (!label && !error && !hint) return input;
  return (
    <Field label={label && <span>{label}</span>} error={error} hint={hint} required={required} className={wrapperClassName} htmlFor={inputId}>
      {input}
    </Field>
  );
}

type SelectProps = ComponentProps<'select'> & {
  label?: ReactNode;
  error?: string;
  hint?: ReactNode;
  options: { value: string; label: string }[];
  placeholder?: string;
  wrapperClassName?: string;
};
export function Select({ label, error, hint, options, placeholder, required, className, wrapperClassName, id, ...rest }: SelectProps) {
  const auto = useId();
  const selectId = id ?? auto;
  const select = (
    <select id={selectId} required={required} className={clsx('input pr-8', error && 'input-error', className)} aria-invalid={!!error} {...rest}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  if (!label && !error && !hint) return select;
  return (
    <Field label={label} error={error} hint={hint} required={required} className={wrapperClassName} htmlFor={selectId}>
      {select}
    </Field>
  );
}

type TextareaProps = ComponentProps<'textarea'> & { label?: ReactNode; error?: string; hint?: ReactNode; wrapperClassName?: string };
export function Textarea({ label, error, hint, required, className, wrapperClassName, rows = 3, id, ...rest }: TextareaProps) {
  const auto = useId();
  const taId = id ?? auto;
  const ta = <textarea id={taId} rows={rows} required={required} className={clsx('input', error && 'input-error', className)} aria-invalid={!!error} {...rest} />;
  if (!label && !error && !hint) return ta;
  return (
    <Field label={label} error={error} hint={hint} required={required} className={wrapperClassName} htmlFor={taId}>
      {ta}
    </Field>
  );
}

export function Checkbox({ label, className, ...rest }: ComponentProps<'input'> & { label: ReactNode }) {
  return (
    <label className={clsx('inline-flex cursor-pointer items-start gap-2 text-sm text-slate-700', className)}>
      <input type="checkbox" className="mt-0.5 size-4 rounded border-slate-300 text-action-600 accent-action-600" {...rest} />
      <span>{label}</span>
    </label>
  );
}

/** Buscador con espera de 300 ms antes de lanzar la consulta. */
export function SearchInput({ value, onChange, placeholder = 'Buscar…', className, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string; autoFocus?: boolean }) {
  const [local, setLocal] = useState(value);
  const first = useRef(true);
  useEffect(() => setLocal(value), [value]);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      if (local !== value) onChange(local);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local]);
  return (
    <div className={clsx('relative', className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" />
      <input value={local} autoFocus={autoFocus} onChange={(e) => setLocal(e.target.value)} placeholder={placeholder} className="input pl-8" type="search" />
    </div>
  );
}

// ───────────────────────── Modal ─────────────────────────

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  size = 'md',
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className={clsx(
        'm-auto w-[calc(100%-2rem)] rounded-xl border border-slate-200 bg-white p-0 text-slate-800 shadow-2xl backdrop:bg-slate-900/40 backdrop:backdrop-blur-[1px]',
        { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' }[size],
      )}
    >
      <div className="flex max-h-[90vh] flex-col">
        <header className="flex items-center justify-between border-b border-slate-100 px-5 py-3">
          <h2 id={titleId} className="text-base font-semibold">
            {title}
          </h2>
          <IconButton label="Cerrar" onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </header>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">{footer}</footer>}
      </div>
    </dialog>
  );
}

// ───────────────────────── Pestañas ─────────────────────────

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { value: T; label: ReactNode; count?: number; hidden?: boolean }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
      {tabs
        .filter((t) => !t.hidden)
        .map((t) => (
          <button
            key={t.value}
            role="tab"
            aria-selected={t.value === value}
            onClick={() => onChange(t.value)}
            className={clsx(
              '-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap',
              t.value === value ? 'border-action-600 text-action-700' : 'border-transparent text-slate-500 hover:text-slate-800',
            )}
          >
            {t.label}
            {t.count !== undefined && t.count > 0 && <span className="rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{t.count}</span>}
          </button>
        ))}
    </div>
  );
}

// ───────────────────────── Tablas ─────────────────────────

export interface Column<T> {
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: 'left' | 'right' | 'center';
}

export function DataTable<T>({
  columns,
  rows,
  rowKey,
  onRowClick,
  empty,
  loading,
  footer,
}: {
  columns: Column<T>[];
  rows: T[] | undefined;
  rowKey: (row: T) => string;
  onRowClick?: (row: T) => void;
  empty?: ReactNode;
  loading?: boolean;
  footer?: ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full divide-y divide-slate-200">
        <thead className="bg-slate-50">
          <tr>
            {columns.map((c, i) => (
              <th key={i} className={clsx('th', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.className)}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 bg-white">
          {loading && !rows?.length ? (
            <tr>
              <td colSpan={columns.length}>
                <Loading />
              </td>
            </tr>
          ) : rows && rows.length > 0 ? (
            rows.map((r) => (
              <tr
                key={rowKey(r)}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                // Filas que abren un detalle: también accesibles con teclado (Tab + Intro o espacio).
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          onRowClick(r);
                        }
                      }
                    : undefined
                }
                className={clsx(onRowClick && 'cursor-pointer outline-none hover:bg-action-50/50 focus-visible:bg-action-50 focus-visible:ring-2 focus-visible:ring-action-500 focus-visible:ring-inset')}
              >
                {columns.map((c, i) => (
                  <td key={i} className={clsx('td', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.className)}>
                    {c.cell(r)}
                  </td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={columns.length}>{empty ?? <EmptyState title="No hay resultados" />}</td>
            </tr>
          )}
        </tbody>
        {footer}
      </table>
    </div>
  );
}

export function Pagination({ page, pages, total, onPage }: { page: number; pages: number; total: number; onPage: (p: number) => void }) {
  return (
    <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
      <span>
        {total} {total === 1 ? 'registro' : 'registros'}
      </span>
      {pages > 1 && (
        <div className="flex items-center gap-1">
          <IconButton label="Página anterior" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <ChevronLeft className="size-4" />
          </IconButton>
          <span>
            Página {page} de {pages}
          </span>
          <IconButton label="Página siguiente" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            <ChevronRight className="size-4" />
          </IconButton>
        </div>
      )}
    </div>
  );
}

export function StatCard({ label, value, hint, tone = 'blue', icon, onClick }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'blue' | 'green' | 'orange' | 'red' | 'navy' | 'gray'; icon?: ReactNode; onClick?: () => void }) {
  const accent = { blue: 'text-action-600 bg-action-50', green: 'text-emerald-600 bg-emerald-50', orange: 'text-orange-600 bg-orange-50', red: 'text-red-600 bg-red-50', navy: 'text-brand-900 bg-slate-100', gray: 'text-slate-500 bg-slate-100' }[tone];
  const Comp = onClick ? 'button' : 'div';
  return (
    <Comp onClick={onClick} className={clsx('card flex items-start gap-3 p-4 text-left', onClick && 'transition hover:border-action-200 hover:shadow-sm')}>
      {icon && <div className={clsx('rounded-lg p-2', accent)}>{icon}</div>}
      <div className="min-w-0">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <p className="mt-0.5 text-2xl font-semibold tracking-tight text-slate-900">{value}</p>
        {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
      </div>
    </Comp>
  );
}
