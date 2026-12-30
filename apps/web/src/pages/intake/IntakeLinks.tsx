import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Copy, ExternalLink, Link2, Pencil, Plus, QrCode, RefreshCw, Trash2 } from 'lucide-react';
import { useConfirm, useToast } from '@/components/feedback';
import { Alert, Badge, Button, Card, DataTable, EmptyState, ErrorState, Input, Modal, PageHeader, Select, Textarea } from '@/components/ui';
import { api, download } from '@/lib/api';
import { ProtectedImage } from '@/components/ProtectedImage';
import { fmtDate, fmtDateTime, toInputDate } from '@/lib/format';
import { useAction, useForm } from '@/lib/hooks';
import { PRIORITY } from '@/lib/labels';
import { toOptions, useBranches, useTechnicians } from '@/lib/queries';

export interface IntakeLink {
  id: string;
  token: string;
  url: string;
  name: string;
  welcomeText: string | null;
  defaultPriority: string;
  active: boolean;
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  branch: { id: string; name: string } | null;
  assignedTech: { id: string; name: string } | null;
  createdBy: { id: string; name: string };
  _count: { tickets: number };
}

const KEY = ['intake-links'];
const expired = (l: IntakeLink) => !!l.expiresAt && new Date(l.expiresAt) < new Date();

function StatusBadge({ link }: { link: IntakeLink }) {
  if (!link.active) return <Badge>Desactivado</Badge>;
  if (expired(link)) return <Badge tone="orange">Caducado</Badge>;
  return <Badge tone="green">Activo</Badge>;
}

/** Enlaces públicos de entrada de tickets: cada envío del formulario crea una reparación. */
export function IntakeLinksPage() {
  const q = useQuery({ queryKey: KEY, queryFn: () => api.get<IntakeLink[]>('/intake-links') });
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<IntakeLink | 'new' | null>(null);
  const [sharing, setSharing] = useState<IntakeLink | null>(null);

  const toggle = useAction((l: IntakeLink) => api.patch<IntakeLink>(`/intake-links/${l.id}`, { active: !l.active }), {
    invalidate: [KEY],
    success: (l) => (l.active ? 'Enlace activado' : 'Enlace desactivado: ya no admite envíos'),
  });
  const regenerate = useAction((l: IntakeLink) => api.post<IntakeLink>(`/intake-links/${l.id}/regenerate`), {
    invalidate: [KEY],
    success: 'Dirección cambiada. La anterior ya no funciona.',
    onSuccess: (l) => setSharing(l),
  });
  const remove = useAction((l: IntakeLink) => api.del(`/intake-links/${l.id}`), { invalidate: [KEY], success: 'Enlace eliminado' });

  const copy = async (l: IntakeLink) => {
    try {
      await navigator.clipboard.writeText(l.url);
      toast.success('Enlace copiado');
    } catch {
      setSharing(l);
    }
  };

  return (
    <>
      <PageHeader
        title="Entrada web de tickets"
        subtitle="Cree enlaces a un formulario público para que cualquier persona pueda enviar una solicitud de reparación. Cada envío aparece al momento como una reparación nueva."
        actions={
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
            Nuevo enlace
          </Button>
        }
      />
      <Card>
        {q.isError ? (
          <ErrorState error={q.error} retry={q.refetch} />
        ) : (
          <DataTable
            rows={q.data}
            loading={q.isLoading}
            rowKey={(l) => l.id}
            empty={
              <EmptyState
                icon={<Link2 className="size-9" />}
                title="Todavía no hay enlaces de entrada"
                description="Cree uno y compártalo por correo, en la web o con un código QR en el mostrador."
                action={
                  <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>
                    Nuevo enlace
                  </Button>
                }
              />
            }
            columns={[
              {
                header: 'Enlace',
                cell: (l) => (
                  <div className="min-w-0">
                    <p className="font-medium">{l.name}</p>
                    <p className="max-w-xs truncate font-mono text-xs text-slate-500" title={l.url}>
                      {l.url}
                    </p>
                  </div>
                ),
              },
              { header: 'Estado', cell: (l) => <StatusBadge link={l} /> },
              {
                header: 'Al recibir',
                cell: (l) => (
                  <div className="text-sm">
                    <p>{l.assignedTech ? `Asignar a ${l.assignedTech.name}` : 'Sin asignar'}</p>
                    <p className="text-xs text-slate-500">
                      Prioridad {(PRIORITY[l.defaultPriority as keyof typeof PRIORITY] ?? l.defaultPriority).toLowerCase()}
                      {l.branch && ` · ${l.branch.name}`}
                    </p>
                  </div>
                ),
              },
              {
                header: 'Solicitudes',
                align: 'right',
                cell: (l) =>
                  l._count.tickets ? (
                    <Link className="link" to={`/tickets?intakeLinkId=${l.id}&open=all`}>
                      {l._count.tickets}
                    </Link>
                  ) : (
                    <span className="text-slate-400">0</span>
                  ),
              },
              {
                header: 'Última / caducidad',
                cell: (l) => (
                  <div className="text-xs text-slate-500">
                    <p>{l.lastUsedAt ? `Última: ${fmtDateTime(l.lastUsedAt)}` : 'Sin envíos'}</p>
                    <p>{l.expiresAt ? `Caduca: ${fmtDate(l.expiresAt)}` : 'Sin caducidad'}</p>
                  </div>
                ),
              },
              { header: 'Creado por', cell: (l) => <span className="text-sm">{l.createdBy.name}</span> },
              {
                header: <span className="sr-only">Acciones</span>,
                align: 'right',
                cell: (l) => (
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => copy(l)} title="Copiar enlace" aria-label={`Copiar enlace ${l.name}`} />
                    <Button size="sm" variant="ghost" icon={<QrCode className="size-3.5" />} onClick={() => setSharing(l)} title="Compartir y código QR" aria-label={`Compartir ${l.name}`} />
                    <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(l)} title="Editar" aria-label={`Editar ${l.name}`} />
                    <Button size="sm" onClick={() => toggle.mutate(l)} loading={toggle.isPending && toggle.variables?.id === l.id}>
                      {l.active ? 'Desactivar' : 'Activar'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<RefreshCw className="size-3.5" />}
                      title="Cambiar la dirección"
                      aria-label={`Cambiar la dirección de ${l.name}`}
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'Cambiar la dirección del enlace',
                          message: 'Se generará una dirección nueva y la actual dejará de funcionar. Úselo si el enlace se ha difundido donde no debía.',
                          confirmLabel: 'Cambiar dirección',
                        });
                        if (ok.confirmed) regenerate.mutate(l);
                      }}
                    />
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={<Trash2 className="size-3.5 text-red-600" />}
                      title="Eliminar"
                      aria-label={`Eliminar ${l.name}`}
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'Eliminar enlace',
                          message: `«${l.name}» dejará de funcionar. Las ${l._count.tickets} reparaciones recibidas se conservan.`,
                          confirmLabel: 'Eliminar',
                          danger: true,
                        });
                        if (ok.confirmed) remove.mutate(l);
                      }}
                    />
                  </div>
                ),
              },
            ]}
          />
        )}
      </Card>
      <Alert className="mt-4" tone="blue" title="Cómo funciona">
        El formulario pide nombre, teléfono, correo opcional, el equipo y la avería, y exige aceptar la información de protección de datos. Cada envío crea el cliente (o
        reutiliza su ficha si coinciden correo y teléfono), el equipo y una reparación en estado «Recibido», y avisa a recepción, a los responsables y al técnico asignado.
        El remitente recibe el número y el código de consulta para seguirla. El enlace solo permite enviar solicitudes: no da acceso a ningún dato.
      </Alert>
      {editing && (
        <LinkFormModal
          link={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(l, created) => {
            setEditing(null);
            if (created) setSharing(l);
          }}
        />
      )}
      {sharing && <ShareModal link={sharing} onClose={() => setSharing(null)} onCopy={() => copy(sharing)} />}
    </>
  );
}

function LinkFormModal({ link, onClose, onSaved }: { link: IntakeLink | null; onClose: () => void; onSaved: (l: IntakeLink, created: boolean) => void }) {
  const techs = useTechnicians();
  const branches = useBranches();
  const f = useForm({
    name: link?.name ?? '',
    welcomeText: link?.welcomeText ?? '',
    branchId: link?.branch?.id ?? '',
    assignedTechId: link?.assignedTech?.id ?? '',
    defaultPriority: link?.defaultPriority ?? 'NORMAL',
    expiresAt: toInputDate(link?.expiresAt),
  });
  const save = useAction(
    () => {
      const v = f.values;
      const payload = {
        ...v,
        welcomeText: v.welcomeText || null,
        branchId: v.branchId || null,
        assignedTechId: v.assignedTechId || null,
        // La fecha indicada es el último día válido: caduca al terminar ese día.
        expiresAt: v.expiresAt ? new Date(`${v.expiresAt}T23:59:59`).toISOString() : null,
      };
      return link ? api.patch<IntakeLink>(`/intake-links/${link.id}`, payload) : api.post<IntakeLink>('/intake-links', payload);
    },
    { invalidate: [KEY], success: link ? 'Enlace guardado' : 'Enlace creado', onSuccess: (l) => onSaved(l, !link) },
  );
  const err = save.fieldErrors;
  return (
    <Modal
      open
      onClose={onClose}
      title={link ? 'Editar enlace de entrada' : 'Nuevo enlace de entrada'}
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate()}>
            {link ? 'Guardar' : 'Crear enlace'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Input label="Nombre interno" required placeholder="Mostrador, web de la fundación, centro X…" hint="Solo lo ve el personal; sirve para saber por dónde llegó cada solicitud" error={err.name} autoFocus {...f.bind('name')} />
        <Textarea label="Texto de bienvenida" rows={3} placeholder="Se muestra encima del formulario" error={err.welcomeText} {...f.bind('welcomeText')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Asignar al técnico" placeholder="Sin asignar" options={toOptions(techs.data)} error={err.assignedTechId} {...f.bind('assignedTechId')} />
          <Select label="Prioridad" options={Object.entries(PRIORITY).map(([value, label]) => ({ value, label }))} {...f.bind('defaultPriority')} />
          {(branches.data?.length ?? 0) > 0 && <Select label="Sucursal" placeholder="Sin sucursal" options={toOptions(branches.data)} error={err.branchId} {...f.bind('branchId')} />}
          <Input label="Válido hasta" type="date" hint="Vacío: sin caducidad" error={err.expiresAt} {...f.bind('expiresAt')} />
        </div>
      </form>
    </Modal>
  );
}

function ShareModal({ link, onClose, onCopy }: { link: IntakeLink; onClose: () => void; onCopy: () => void }) {
  const toast = useToast();
  return (
    <Modal open onClose={onClose} title={`Compartir «${link.name}»`} size="sm" footer={<Button onClick={onClose}>Cerrar</Button>}>
      <div className="space-y-4">
        {(!link.active || expired(link)) && <Alert tone="orange">Este enlace no admite envíos ahora mismo: actívelo o amplíe su caducidad.</Alert>}
        <div className="flex gap-2">
          <input className="input flex-1 font-mono text-xs" readOnly value={link.url} onFocus={(e) => e.target.select()} aria-label="Dirección del formulario" />
          <Button icon={<Copy className="size-4" />} onClick={onCopy}>
            Copiar
          </Button>
        </div>
        <div className="flex flex-col items-center gap-2 rounded-lg border border-slate-200 p-4">
          <ProtectedImage path={`/intake-links/${link.id}/qr.svg?v=${link.token.slice(0, 6)}`} alt={`Código QR del enlace ${link.name}`} className="size-48" />
          <button type="button" className="link text-sm" onClick={() => download(`/intake-links/${link.id}/qr.svg`).catch(toast.error)}>
            Descargar el código QR
          </button>
        </div>
        <a className="link inline-flex items-center gap-1 text-sm" href={link.url} target="_blank" rel="noreferrer">
          <ExternalLink className="size-4" /> Abrir el formulario
        </a>
      </div>
    </Modal>
  );
}
