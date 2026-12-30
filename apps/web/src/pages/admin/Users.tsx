import { useQuery } from '@tanstack/react-query';
import { KeyRound, LockOpen, LogOut, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { useConfirm } from '@/components/feedback';
import { Alert, Badge, Button, Checkbox, DataTable, EmptyState, ErrorState, Input, Modal, PageHeader, Pagination, SearchInput, Select, Tabs } from '@/components/ui';
import { api, type Paged } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDateTime } from '@/lib/format';
import { clean, useAction, useUrlFilters } from '@/lib/hooks';
import { ROLE, type Role } from '@/lib/labels';
import { toOptions, useBranches, useDepartments } from '@/lib/queries';

interface UserRow {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: string;
  roleLabel: string;
  active: boolean;
  branchId: string | null;
  departmentId: string | null;
  hourlyRate: number | null;
  color: string | null;
  lastLoginAt: string | null;
  lockedUntil: string | null;
  mustChangePassword: boolean;
  createdAt: string;
  branch: { id: string; name: string } | null;
  department: { id: string; name: string } | null;
  client: { id: string; name: string; code: string } | null;
}

const STAFF_ROLES: Role[] = ['ADMIN', 'RESPONSABLE_TECNICO', 'TECNICO', 'RECEPCION'];
const ROLE_HELP: Record<string, string> = {
  ADMIN: 'Acceso total: configuración, usuarios, facturación, auditoría y copias de seguridad.',
  RESPONSABLE_TECNICO: 'Supervisa el taller: asigna trabajos, control de calidad, inventario, repuestos y presupuestos.',
  TECNICO: 'Trabaja en las reparaciones asignadas: diagnóstico, tiempos, materiales y solicitudes de repuestos.',
  RECEPCION: 'Atiende clientes: alta de equipos y reparaciones, presupuestos, entregas, cobros y citas.',
};

export function UsersPage() {
  const { user: me } = useAuth();
  const confirm = useConfirm();
  const { filters: f, setFilter } = useUrlFilters({ scope: 'staff', q: '', role: '', active: 'true', page: '1' });
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null);
  const [resetting, setResetting] = useState<UserRow | null>(null);
  const params = { scope: f.scope, q: f.q, role: f.role, active: f.active === 'all' ? '' : f.active, page: f.page, pageSize: 50 };
  const list = useQuery({ queryKey: ['users', params], queryFn: () => api.get<Paged<UserRow>>('/users', params) });
  const unlock = useAction((id: string) => api.post(`/users/${id}/unlock`), { success: 'Usuario desbloqueado', invalidate: [['users']] });
  const logoutAll = useAction((id: string) => api.del<{ revoked: number }>(`/users/${id}/sessions`), { success: (r) => `${r.revoked} sesión(es) cerrada(s)`, invalidate: [['users']] });
  const toggle = useAction(({ id, active }: { id: string; active: boolean }) => api.patch(`/users/${id}`, { active }), { success: 'Usuario actualizado', invalidate: [['users']] });
  const isStaff = f.scope === 'staff';

  return (
    <>
      <PageHeader
        title="Usuarios"
        subtitle="Cuentas del personal y accesos de clientes al portal"
        actions={
          isStaff && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
              Nuevo usuario
            </Button>
          )
        }
      />
      <Tabs
        value={f.scope}
        onChange={(v) => setFilter({ scope: v, role: '' })}
        tabs={[
          { value: 'staff', label: 'Personal' },
          { value: 'clients', label: 'Portal de clientes' },
        ]}
      />
      <div className="card mb-4 grid gap-2 p-3 sm:grid-cols-4">
        <SearchInput className="sm:col-span-2" value={f.q} onChange={(v) => setFilter({ q: v })} placeholder="Nombre o correo…" />
        {isStaff && <Select value={f.role} onChange={(e) => setFilter({ role: e.target.value })} placeholder="Todos los roles" options={STAFF_ROLES.map((r) => ({ value: r, label: ROLE[r]! }))} />}
        <Select
          value={f.active}
          onChange={(e) => setFilter({ active: e.target.value })}
          options={[
            { value: 'true', label: 'Activos' },
            { value: 'false', label: 'Desactivados' },
            { value: 'all', label: 'Todos' },
          ]}
        />
      </div>
      {!isStaff && (
        <Alert tone="blue" className="mb-4">
          Los accesos al portal se crean desde la ficha del cliente (pestaña «Portal»). El cliente recibe un enlace para activar su cuenta y elegir su contraseña.
        </Alert>
      )}
      <div className="card">
        {list.isError ? (
          <ErrorState error={list.error} retry={list.refetch} />
        ) : (
          <DataTable
            rows={list.data?.items}
            loading={list.isLoading}
            rowKey={(u) => u.id}
            onRowClick={isStaff ? (u) => setEditing(u) : undefined}
            empty={<EmptyState title="No hay usuarios" />}
            columns={[
              {
                header: 'Usuario',
                cell: (u) => (
                  <span className="flex items-center gap-2">
                    {isStaff && <span className="size-3 shrink-0 rounded-full" style={{ background: u.color ?? '#cbd5e1' }} />}
                    <span>
                      <span className="font-medium">{u.name}</span>
                      {u.id === me?.id && <span className="ml-1 text-xs text-slate-400">(usted)</span>}
                      <span className="block text-xs text-slate-500">{u.email}</span>
                    </span>
                  </span>
                ),
              },
              isStaff
                ? { header: 'Rol', cell: (u) => <Badge tone={u.role === 'ADMIN' ? 'navy' : 'blue'}>{u.roleLabel}</Badge> }
                : { header: 'Cliente', cell: (u) => (u.client ? <Link className="link" to={`/clientes/${u.client.id}`} onClick={(e) => e.stopPropagation()}>{u.client.name}</Link> : '—') },
              ...(isStaff ? [{ header: 'Sucursal / dpto.', cell: (u: UserRow) => <span className="text-xs">{[u.branch?.name, u.department?.name].filter(Boolean).join(' · ') || '—'}</span> }] : []),
              { header: 'Último acceso', cell: (u) => (u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : <span className="text-xs text-slate-400">{u.mustChangePassword && !isStaff ? 'Pendiente de activar' : 'Nunca'}</span>) },
              {
                header: 'Estado',
                cell: (u) => (
                  <span className="flex flex-wrap gap-1">
                    {u.active ? <Badge tone="green">Activo</Badge> : <Badge>Desactivado</Badge>}
                    {u.lockedUntil && new Date(u.lockedUntil) > new Date() && <Badge tone="red">Bloqueado</Badge>}
                    {u.mustChangePassword && isStaff && <Badge tone="orange">Debe cambiar contraseña</Badge>}
                  </span>
                ),
              },
              {
                header: '',
                align: 'right',
                cell: (u) => (
                  <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                    {u.lockedUntil && new Date(u.lockedUntil) > new Date() && (
                      <Button size="sm" variant="ghost" icon={<LockOpen className="size-3.5" />} onClick={() => unlock.mutate(u.id)}>
                        Desbloquear
                      </Button>
                    )}
                    {isStaff && (
                      <Button size="sm" variant="ghost" icon={<KeyRound className="size-3.5" />} onClick={() => setResetting(u)}>
                        Contraseña
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<LogOut className="size-3.5" />}
                      onClick={async () => {
                        const r = await confirm({ title: 'Cerrar sesiones', message: `Se cerrarán todas las sesiones abiertas de ${u.name} en cualquier dispositivo.`, confirmLabel: 'Cerrar sesiones' });
                        if (r.confirmed) logoutAll.mutate(u.id);
                      }}
                    >
                      Sesiones
                    </Button>
                    {u.id !== me?.id && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className={u.active ? 'text-red-600' : 'text-emerald-700'}
                        onClick={async () => {
                          if (u.active) {
                            const r = await confirm({ title: 'Desactivar usuario', message: `${u.name} no podrá iniciar sesión y se cerrarán sus sesiones. Su historial se conserva.`, confirmLabel: 'Desactivar', danger: true });
                            if (!r.confirmed) return;
                          }
                          toggle.mutate({ id: u.id, active: !u.active });
                        }}
                      >
                        {u.active ? 'Desactivar' : 'Activar'}
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        )}
        {list.data && <Pagination page={list.data.page} pages={list.data.pages} total={list.data.total} onPage={(p) => setFilter({ page: String(p) })} />}
      </div>
      {editing && <UserFormModal user={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />}
    </>
  );
}

const PALETTE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];

function UserFormModal({ user, onClose }: { user: UserRow | null; onClose: () => void }) {
  const branches = useBranches();
  const departments = useDepartments();
  const [v, setV] = useState({
    name: user?.name ?? '',
    email: user?.email ?? '',
    phone: user?.phone ?? '',
    role: user?.role ?? 'TECNICO',
    branchId: user?.branchId ?? '',
    departmentId: user?.departmentId ?? '',
    hourlyRate: user?.hourlyRate != null ? String(user.hourlyRate) : '',
    color: user?.color ?? PALETTE[0]!,
    password: '',
  });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const save = useAction(
    () => {
      const payload = {
        ...clean({ name: v.name, email: v.email, phone: v.phone, branchId: v.branchId, departmentId: v.departmentId }),
        role: v.role,
        color: v.color,
        hourlyRate: v.hourlyRate === '' ? null : Number(v.hourlyRate.replace(',', '.')),
      };
      return user ? api.patch(`/users/${user.id}`, payload) : api.post('/users', { ...payload, password: v.password });
    },
    { success: user ? 'Usuario actualizado' : 'Usuario creado. Deberá cambiar la contraseña en su primer acceso.', invalidate: [['users'], ['technicians'], ['staff']], onSuccess: onClose },
  );
  const e = save.fieldErrors;
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={user ? user.name : 'Nuevo usuario'}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Nombre completo" required value={v.name} onChange={(x) => set({ name: x.target.value })} error={e.name} />
        <Input label="Correo electrónico (usuario)" type="email" required value={v.email} onChange={(x) => set({ email: x.target.value })} error={e.email} />
        <Input label="Teléfono" value={v.phone} onChange={(x) => set({ phone: x.target.value })} />
        <Select label="Rol" value={v.role} onChange={(x) => set({ role: x.target.value })} options={STAFF_ROLES.map((r) => ({ value: r, label: ROLE[r]! }))} hint={ROLE_HELP[v.role]} />
        <Select label="Sucursal" value={v.branchId} onChange={(x) => set({ branchId: x.target.value })} placeholder="Sin asignar" options={toOptions(branches.data)} />
        <Select label="Departamento" value={v.departmentId} onChange={(x) => set({ departmentId: x.target.value })} placeholder="Sin asignar" options={toOptions(departments.data)} />
        <Input label="Coste/hora interno (€)" inputMode="decimal" value={v.hourlyRate} onChange={(x) => set({ hourlyRate: x.target.value })} hint="Opcional, para análisis de rentabilidad" />
        <div>
          <p className="label">Color en agenda y tablero</p>
          <div className="flex flex-wrap gap-1.5">
            {PALETTE.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Color ${c}`}
                aria-pressed={v.color === c}
                className={`size-7 rounded-full border-2 ${v.color === c ? 'border-slate-900' : 'border-white'} shadow-sm`}
                style={{ background: c }}
                onClick={() => set({ color: c })}
              />
            ))}
          </div>
        </div>
        {!user && (
          <Input
            wrapperClassName="sm:col-span-2"
            label="Contraseña inicial"
            type="password"
            autoComplete="new-password"
            required
            value={v.password}
            onChange={(x) => set({ password: x.target.value })}
            error={e.password}
            hint="Mínimo 10 caracteres con letras y números. Se pedirá cambiarla en el primer acceso."
          />
        )}
      </div>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const reset = useAction(() => api.post(`/users/${user.id}/reset-password`, { password }), {
    success: 'Contraseña restablecida. Se han cerrado sus sesiones.',
    invalidate: [['users']],
    onSuccess: onClose,
  });
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={`Restablecer contraseña · ${user.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={reset.isPending} onClick={() => reset.mutate()}>
            Restablecer
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <Input label="Nueva contraseña temporal" type={show ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} error={reset.fieldErrors.password} />
        <Checkbox label="Mostrar" checked={show} onChange={(e) => setShow(e.target.checked)} />
        <p className="text-xs text-slate-500">Comuníquesela por un canal seguro. Se le pedirá cambiarla al iniciar sesión y el bloqueo por intentos fallidos se reinicia.</p>
      </div>
    </Modal>
  );
}
