import { useQuery } from '@tanstack/react-query';
import { Navigate, useParams } from 'react-router';
import { Alert, Loading } from '@/components/ui';
import { PublicShell } from '@/layouts/PublicShell';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

/** Código QR de la etiqueta de un ticket: abre su ficha (con sesión del personal). */
export function QrTicketRedirect() {
  const { number = '' } = useParams();
  const { user, loading } = useAuth();
  const q = useQuery({
    queryKey: ['by-number', number],
    queryFn: () => api.get<{ id: string }>(`/tickets/by-number/${encodeURIComponent(number)}`),
    enabled: !!user,
    retry: false,
  });
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" state={{ from: `/t/${number}` }} replace />;
  if (q.data) return <Navigate to={`/tickets/${q.data.id}`} replace />;
  if (q.isError)
    return (
      <PublicShell>
        <Alert tone="red">{(q.error as Error).message}</Alert>
      </PublicShell>
    );
  return <Loading />;
}

/** Código QR de la etiqueta de un equipo: abre su ficha (con sesión del personal). */
export function QrDeviceRedirect() {
  const { id = '' } = useParams();
  const { user, loading } = useAuth();
  if (loading) return <Loading />;
  if (!user) return <Navigate to="/login" state={{ from: `/equipos/${id}` }} replace />;
  return <Navigate to={`/equipos/${id}`} replace />;
}
