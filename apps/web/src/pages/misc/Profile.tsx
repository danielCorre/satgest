import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Alert, Button, Card, Checkbox, DataTable, Input, PageHeader, Select } from '@/components/ui';
import { useConfirm } from '@/components/feedback';
import { api } from '@/lib/api';
import { useAuth, useUser, type SessionUser } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';
import { useAction } from '@/lib/hooks';
import { CONTACT_CHANNEL, options } from '@/lib/labels';

interface SessionRow {
  id: string;
  ip: string | null;
  userAgent: string | null;
  createdAt: string;
  lastActivityAt: string;
  current: boolean;
}

/** Perfil del usuario: datos, contraseña, sesiones abiertas y (clientes) preferencias de aviso. */
export function ProfilePage() {
  const user = useUser();
  const { setUser, refresh } = useAuth();
  const confirm = useConfirm();
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [pw, setPw] = useState({ current: '', next: '', repeat: '' });
  const [pwError, setPwError] = useState<string | null>(null);

  const saveProfile = useAction(() => api.patch<{ user: SessionUser }>('/auth/profile', { name, phone: phone || null }), {
    success: 'Datos actualizados',
    onSuccess: (r) => setUser(r.user),
  });
  const changePw = useAction(() => api.post('/auth/password', { currentPassword: pw.current, newPassword: pw.next }), {
    success: 'Contraseña cambiada. Se han cerrado el resto de sesiones.',
    onSuccess: async () => {
      setPw({ current: '', next: '', repeat: '' });
      await refresh();
    },
  });
  const sessions = useQuery({ queryKey: ['my-sessions'], queryFn: () => api.get<SessionRow[]>('/auth/sessions') });
  const revoke = useAction((id: string) => api.del(`/auth/sessions/${id}`), { success: 'Sesión cerrada', invalidate: [['my-sessions']] });

  return (
    <>
      <PageHeader title="Mi perfil y seguridad" subtitle={`${user.email} · ${user.roleLabel}`} />
      {user.mustChangePassword && (
        <Alert tone="orange" className="mb-4" title="Cambio de contraseña obligatorio">
          Por seguridad debe establecer una contraseña personal antes de usar la aplicación.
        </Alert>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Datos personales">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              saveProfile.mutate();
            }}
          >
            <Input label="Nombre" required value={name} onChange={(e) => setName(e.target.value)} error={saveProfile.fieldErrors.name} />
            <Input label="Teléfono" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <Input label="Correo electrónico" value={user.email} disabled hint="Para cambiar el correo contacte con el administrador." />
            <Button type="submit" variant="primary" loading={saveProfile.isPending} disabled={user.mustChangePassword}>
              Guardar
            </Button>
          </form>
        </Card>
        <Card title="Cambiar contraseña">
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setPwError(null);
              if (pw.next !== pw.repeat) return setPwError('Las contraseñas nuevas no coinciden');
              changePw.mutate();
            }}
          >
            {pwError && <Alert tone="red">{pwError}</Alert>}
            <Input label="Contraseña actual" type="password" autoComplete="current-password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} />
            <Input
              label="Nueva contraseña"
              type="password"
              autoComplete="new-password"
              required
              value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })}
              hint="Mínimo 10 caracteres, con letras y números."
              error={changePw.fieldErrors.newPassword}
            />
            <Input label="Repita la nueva contraseña" type="password" autoComplete="new-password" required value={pw.repeat} onChange={(e) => setPw({ ...pw, repeat: e.target.value })} />
            <Button type="submit" variant="primary" loading={changePw.isPending}>
              Cambiar contraseña
            </Button>
          </form>
        </Card>
        {user.role === 'CLIENTE' && <ClientPreferences />}
        <Card title="Sesiones abiertas" className="lg:col-span-2" bodyClassName="p-0">
          <DataTable
            rows={sessions.data}
            loading={sessions.isLoading}
            rowKey={(r) => r.id}
            columns={[
              { header: 'Dispositivo', cell: (r) => <span className="line-clamp-1 max-w-md text-xs text-slate-600">{r.userAgent ?? '—'}</span> },
              { header: 'IP', cell: (r) => r.ip ?? '—' },
              { header: 'Inicio', cell: (r) => fmtDateTime(r.createdAt) },
              { header: 'Última actividad', cell: (r) => fmtDateTime(r.lastActivityAt) },
              {
                header: '',
                align: 'right',
                cell: (r) =>
                  r.current ? (
                    <span className="text-xs font-medium text-emerald-700">Sesión actual</span>
                  ) : (
                    <Button
                      size="sm"
                      onClick={async () => {
                        if ((await confirm({ title: 'Cerrar sesión', message: 'Se cerrará la sesión en ese dispositivo.' })).confirmed) revoke.mutate(r.id);
                      }}
                    >
                      Cerrar
                    </Button>
                  ),
              },
            ]}
          />
        </Card>
      </div>
    </>
  );
}

function ClientPreferences() {
  const s = useQuery({
    queryKey: ['portal', 'summary'],
    queryFn: () => api.get<{ client: { preferredChannel: string; marketingConsent: boolean } }>('/portal/summary'),
  });
  const [channel, setChannel] = useState<string | null>(null);
  const [marketing, setMarketing] = useState<boolean | null>(null);
  const save = useAction(
    () => api.patch('/portal/preferences', { preferredChannel: channel ?? s.data?.client.preferredChannel, marketingConsent: marketing ?? s.data?.client.marketingConsent }),
    { success: 'Preferencias guardadas', invalidate: [['portal']] },
  );
  if (!s.data) return null;
  return (
    <Card title="Preferencias de comunicación">
      <div className="space-y-3">
        <Select label="¿Cómo desea recibir los avisos de sus reparaciones?" options={options(CONTACT_CHANNEL)} value={channel ?? s.data.client.preferredChannel} onChange={(e) => setChannel(e.target.value)} />
        <Checkbox label="Acepto recibir comunicaciones comerciales y promociones." checked={marketing ?? s.data.client.marketingConsent} onChange={(e) => setMarketing(e.target.checked)} />
        <Button variant="primary" onClick={() => save.mutate()} loading={save.isPending}>
          Guardar preferencias
        </Button>
      </div>
    </Card>
  );
}
