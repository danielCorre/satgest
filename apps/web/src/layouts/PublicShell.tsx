import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Wrench } from 'lucide-react';
import { useCompany } from '@/lib/queries';
import { apiUrl } from '@/lib/api';

/** Marco de las páginas públicas (acceso, seguimiento, activación). */
export function PublicShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  const company = useCompany();
  const c = company.data;
  return (
    <div className="flex min-h-screen flex-col bg-surface">
      <header className="bg-brand-900">
        <div className={`mx-auto flex items-center gap-3 px-4 py-3 ${wide ? 'max-w-4xl' : 'max-w-md'}`}>
          {c?.hasLogo ? (
            <img src={apiUrl('/public/logo')} alt="" className="h-9 max-w-[120px] rounded bg-white object-contain p-1" />
          ) : (
            <div className="flex size-9 items-center justify-center rounded-lg bg-action-500 text-white">
              <Wrench className="size-5" />
            </div>
          )}
          <Link to="/seguimiento" className="font-semibold text-white">
            {c?.name ?? 'Servicio técnico'}
          </Link>
        </div>
      </header>
      <main className={`mx-auto w-full flex-1 px-4 py-8 ${wide ? 'max-w-4xl' : 'max-w-md'}`}>{children}</main>
      <footer className="border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">
        {c && (
          <p>
            {c.legalName}
            {c.address && ` · ${c.address}`}
            {c.phone && ` · ${c.phone}`}
            {c.email && ` · ${c.email}`}
          </p>
        )}
      </footer>
    </div>
  );
}
