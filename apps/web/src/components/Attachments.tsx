import { Camera, FileText, Trash, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { api, filePath, openDocument } from '@/lib/api';
import { ProtectedImage } from './ProtectedImage';
import { fmtDateTime } from '@/lib/format';
import { ATTACHMENT_KIND } from '@/lib/labels';
import { useConfirm } from './feedback';
import { Badge, Button, Checkbox, EmptyState, Input, Modal, Select } from './ui';

export interface Attachment {
  id: string;
  kind: string;
  filename: string;
  mimeType: string;
  size: number;
  caption: string | null;
  isPublic: boolean;
  createdAt: string;
  uploadedBy?: { name: string } | null;
}

/** Galería de adjuntos privados (fotos y documentos) con subida, visibilidad para el cliente y borrado. */
export function AttachmentGallery({
  items,
  uploadPath,
  kinds,
  onChanged,
  canUpload,
  canManage,
}: {
  items: Attachment[];
  uploadPath: string;
  kinds?: { value: string; label: string }[];
  onChanged: () => void;
  canUpload: boolean;
  canManage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [kind, setKind] = useState(kinds?.[0]?.value ?? '');
  const [caption, setCaption] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();

  const upload = async () => {
    setBusy(true);
    setError(null);
    try {
      const fields: Record<string, string> = {};
      if (kinds) fields.kind = kind;
      if (caption) fields.caption = caption;
      if (kinds) fields.isPublic = String(isPublic);
      await api.upload(uploadPath, files, fields);
      setOpen(false);
      setFiles([]);
      setCaption('');
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al subir');
    } finally {
      setBusy(false);
    }
  };

  const visible = items.filter((a) => a.kind !== 'LOGO');
  const signatures = visible.filter((a) => a.kind.startsWith('FIRMA'));
  const others = visible.filter((a) => !a.kind.startsWith('FIRMA'));

  return (
    <div>
      {canUpload && (
        <div className="mb-3 flex justify-end">
          <Button size="sm" variant="primary" icon={<Camera className="size-4" />} onClick={() => setOpen(true)}>
            Añadir fotos o documentos
          </Button>
        </div>
      )}
      {others.length === 0 && signatures.length === 0 ? (
        <EmptyState title="Sin archivos adjuntos" icon={<Camera className="size-9" />} />
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {[...others, ...signatures].map((a) => (
            <figure key={a.id} className="group overflow-hidden rounded-md border border-slate-200 bg-white">
              <button className="block w-full" onClick={() => (a.mimeType.startsWith('image/') ? setPreview(a) : openDocument(filePath(a.id)).catch(() => undefined))}>
                {a.mimeType.startsWith('image/') ? (
                  <ProtectedImage path={filePath(a.id)} alt={a.caption ?? a.filename} loading="lazy" className={`aspect-[4/3] w-full ${a.kind.startsWith('FIRMA') ? 'bg-white object-contain p-2' : 'object-cover'}`} />
                ) : (
                  <div className="flex aspect-[4/3] items-center justify-center bg-slate-50">
                    <FileText className="size-10 text-slate-300" />
                  </div>
                )}
              </button>
              <figcaption className="space-y-1 p-2 text-xs">
                <div className="flex flex-wrap items-center gap-1">
                  <Badge tone={a.kind.startsWith('FIRMA') ? 'violet' : 'gray'}>{ATTACHMENT_KIND[a.kind] ?? a.kind}</Badge>
                  {a.isPublic && <Badge tone="blue">Visible cliente</Badge>}
                </div>
                <p className="truncate text-slate-600" title={a.caption ?? a.filename}>
                  {a.caption ?? a.filename}
                </p>
                <p className="text-slate-400">
                  {fmtDateTime(a.createdAt)}
                  {a.uploadedBy && ` · ${a.uploadedBy.name}`}
                </p>
                {canManage && !a.kind.startsWith('FIRMA') && (
                  <div className="flex gap-1 pt-1">
                    {kinds && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          await api.patch(`/files/${a.id}`, { isPublic: !a.isPublic });
                          onChanged();
                        }}
                      >
                        {a.isPublic ? 'Ocultar al cliente' : 'Mostrar al cliente'}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600"
                      aria-label="Eliminar"
                      onClick={async () => {
                        if (!(await confirm({ title: 'Eliminar archivo', message: a.filename, danger: true, confirmLabel: 'Eliminar' })).confirmed) return;
                        await api.del(`/files/${a.id}`);
                        onChanged();
                      }}
                    >
                      <Trash className="size-3.5" />
                    </Button>
                  </div>
                )}
              </figcaption>
            </figure>
          ))}
        </div>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Añadir archivos"
        size="sm"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancelar</Button>
            <Button variant="primary" loading={busy} disabled={!files.length} onClick={upload} icon={<Upload className="size-4" />}>
              Subir {files.length > 0 && `(${files.length})`}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          {kinds && <Select label="Tipo" options={kinds} value={kind} onChange={(e) => setKind(e.target.value)} />}
          <div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept={kind === 'DOCUMENTO' ? 'image/*,application/pdf' : 'image/*'}
              capture={kind !== 'DOCUMENTO' ? 'environment' : undefined}
              className="hidden"
              onChange={(e) => setFiles(Array.from(e.target.files ?? []).slice(0, 10))}
            />
            <Button className="w-full" icon={<Camera className="size-4" />} onClick={() => inputRef.current?.click()}>
              {files.length ? `${files.length} archivo(s) seleccionado(s)` : 'Hacer foto o seleccionar archivos'}
            </Button>
            <p className="mt-1 text-xs text-slate-500">Hasta 10 archivos de 15 MB. Las fotos se optimizan y se eliminan sus metadatos (GPS, etc.).</p>
          </div>
          <Input label="Descripción (opcional)" value={caption} onChange={(e) => setCaption(e.target.value)} />
          {kinds && <Checkbox label="Visible para el cliente en el portal" checked={isPublic} onChange={(e) => setIsPublic(e.target.checked)} />}
        </div>
      </Modal>

      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview?.caption ?? preview?.filename} size="xl">
        {preview && <ProtectedImage path={filePath(preview.id)} alt={preview.caption ?? preview.filename} className="mx-auto max-h-[75vh] object-contain" />}
      </Modal>
    </div>
  );
}
