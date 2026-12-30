import { useQueryClient, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { ClientTicketView, type PublicTicket } from '@/components/ClientTicketView';
import { Alert, Button, Input, Loading } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PublicShell } from '@/layouts/PublicShell';
import { apiUrl } from '@/lib/api';

/** Consulta pública del estado de una reparación con número + código del resguardo. */
export function TrackingPage() {
  const [sp, setSp] = useSearchParams();
  const [number, setNumber] = useState(sp.get('numero') ?? '');
  const [code, setCode] = useState(sp.get('codigo') ?? '');
  const [creds, setCreds] = useState<{ number: string; code: string } | null>(sp.get('numero') && sp.get('codigo') ? { number: sp.get('numero')!, code: sp.get('codigo')! } : null);
  const qc = useQueryClient();

  const q = useQuery({
    queryKey: ['track', creds],
    queryFn: () => api.post<PublicTicket>('/public/track', creds),
    enabled: !!creds,
    retry: false,
  });

  useEffect(() => {
    // El código no se deja en la barra de direcciones una vez validado.
    if (q.data && sp.get('codigo')) setSp({ numero: q.data.number }, { replace: true });
  }, [q.data, sp, setSp]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['track', creds] });

  return (
    <PublicShell wide={!!q.data}>
      {q.data && creds ? (
        <>
          <div className="mb-4 flex items-center justify-between">
            <button className="text-sm link" onClick={() => setCreds(null)}>
              ← Consultar otra reparación
            </button>
          </div>
          <ClientTicketView
            ticket={q.data}
            actions={{
              openQuotePdf: (id) => window.open(apiUrl(`/public/track/quotes/${id}/pdf?number=${encodeURIComponent(creds.number)}&code=${encodeURIComponent(creds.code)}`), '_blank', 'noopener'),
              decide: async (id, payload) => {
                await api.post(`/public/track/quotes/${id}/decision`, { ...creds, ...payload });
                await refresh();
              },
              sendMessage: async (body) => {
                await api.post('/public/track/messages', { ...creds, body });
                await refresh();
              },
            }}
          />
        </>
      ) : (
        <div className="card p-6">
          <h1 className="text-lg font-semibold">Estado de su reparación</h1>
          <p className="mt-1 text-sm text-slate-500">Introduzca el número de reparación y el código de consulta que figuran en su resguardo de depósito.</p>
          <form
            className="mt-5 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              setCreds({ number: number.trim().toUpperCase(), code: code.trim().toUpperCase() });
            }}
          >
            {q.isError && <Alert tone="red">{(q.error as Error).message}</Alert>}
            <Input label="Número de reparación" placeholder="SAT-2026-00001" required value={number} onChange={(e) => setNumber(e.target.value)} autoFocus={!number} />
            <Input label="Código de consulta" placeholder="Código de 8 caracteres" required value={code} onChange={(e) => setCode(e.target.value)} autoFocus={!!number} autoComplete="off" />
            <Button type="submit" variant="primary" className="w-full" loading={q.isFetching}>
              Consultar
            </Button>
          </form>
          <p className="mt-5 text-center text-sm text-slate-500">
            ¿Tiene cuenta de cliente?{' '}
            <Link to="/login" className="link">
              Acceda a su área privada
            </Link>
          </p>
        </div>
      )}
    </PublicShell>
  );
}

/** Destino de los códigos QR de las etiquetas: /t/:numero (ticket) y /d/:id (equipo). */
export function QrTicketRedirect() {
  const { number = '' } = useParams();
  const { user, loading, isStaff } = useAuth();
  const q = useQuery({
    queryKey: ['by-number', number],
    queryFn: () => api.get<{ id: string }>(`/tickets/by-number/${encodeURIComponent(number)}`),
    enabled: isStaff,
    retry: false,
  });
  if (loading) return <Loading />;
  if (!user || !isStaff) return <Navigate to={`/seguimiento?numero=${encodeURIComponent(number)}`} replace />;
  if (q.data) return <Navigate to={`/tickets/${q.data.id}`} replace />;
  if (q.isError)
    return (
      <PublicShell>
        <Alert tone="red">{(q.error as Error).message}</Alert>
      </PublicShell>
    );
  return <Loading />;
}

export function QrDeviceRedirect() {
  const { id = '' } = useParams();
  const { user, loading, isStaff } = useAuth();
  if (loading) return <Loading />;
  if (user && isStaff) return <Navigate to={`/equipos/${id}`} replace />;
  if (user) return <Navigate to="/portal/equipos" replace />;
  return <Navigate to="/login" state={{ from: `/equipos/${id}` }} replace />;
}
