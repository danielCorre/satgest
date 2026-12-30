import clsx from 'clsx';
import { CircleCheck, CircleX, Info, X } from 'lucide-react';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { Button, Modal, Textarea } from './ui';

// ───────────────── Avisos emergentes (toasts) ─────────────────

type ToastTone = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}
interface ToastApi {
  success: (m: string) => void;
  error: (m: string | unknown) => void;
  info: (m: string) => void;
}
const ToastCtx = createContext<ToastApi | null>(null);

// ───────────────── Confirmaciones ─────────────────

interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  /** Pide un texto (p. ej. motivo de cancelación). */
  input?: { label: string; required?: boolean; placeholder?: string };
}
type ConfirmFn = (o: ConfirmOptions) => Promise<{ confirmed: boolean; text: string }>;
const ConfirmCtx = createContext<ConfirmFn | null>(null);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const seq = useRef(0);
  const push = useCallback((tone: ToastTone, message: string) => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, tone, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' ? 7000 : 4000);
  }, []);
  const toastApi = useRef<ToastApi>({
    success: (m) => push('success', m),
    error: (m) => push('error', typeof m === 'string' ? m : m instanceof Error ? m.message : 'Se ha producido un error'),
    info: (m) => push('info', m),
  }).current;

  const [confirmState, setConfirmState] = useState<(ConfirmOptions & { resolve: (r: { confirmed: boolean; text: string }) => void }) | null>(null);
  const [text, setText] = useState('');
  const confirm = useCallback<ConfirmFn>(
    (o) =>
      new Promise((resolve) => {
        setText('');
        setConfirmState({ ...o, resolve });
      }),
    [],
  );
  const close = (confirmed: boolean) => {
    confirmState?.resolve({ confirmed, text: text.trim() });
    setConfirmState(null);
  };

  return (
    <ToastCtx.Provider value={toastApi}>
      <ConfirmCtx.Provider value={confirm}>
        {children}
        <Modal
          open={!!confirmState}
          onClose={() => close(false)}
          title={confirmState?.title}
          size="sm"
          footer={
            <>
              <Button onClick={() => close(false)}>Cancelar</Button>
              <Button
                variant={confirmState?.danger ? 'danger' : 'primary'}
                disabled={!!confirmState?.input?.required && !text.trim()}
                onClick={() => close(true)}
              >
                {confirmState?.confirmLabel ?? 'Confirmar'}
              </Button>
            </>
          }
        >
          {confirmState?.message && <div className="text-sm text-slate-600">{confirmState.message}</div>}
          {confirmState?.input && (
            <Textarea
              wrapperClassName="mt-3"
              label={confirmState.input.label}
              required={confirmState.input.required}
              placeholder={confirmState.input.placeholder}
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
            />
          )}
        </Modal>
        <div className="pointer-events-none fixed right-4 bottom-4 z-[100] flex w-full max-w-sm flex-col gap-2" aria-live="polite">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={clsx(
                'pointer-events-auto flex items-start gap-2 rounded-lg border bg-white px-3 py-2.5 text-sm shadow-lg',
                t.tone === 'success' && 'border-emerald-200',
                t.tone === 'error' && 'border-red-200',
                t.tone === 'info' && 'border-action-200',
              )}
            >
              {t.tone === 'success' ? (
                <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" />
              ) : t.tone === 'error' ? (
                <CircleX className="mt-0.5 size-4 shrink-0 text-red-600" />
              ) : (
                <Info className="mt-0.5 size-4 shrink-0 text-action-600" />
              )}
              <p className="flex-1 text-slate-700">{t.message}</p>
              <button className="text-slate-400 hover:text-slate-600" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} aria-label="Cerrar aviso">
                <X className="size-4" />
              </button>
            </div>
          ))}
        </div>
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}

export const useToast = () => {
  const c = useContext(ToastCtx);
  if (!c) throw new Error('FeedbackProvider ausente');
  return c;
};
export const useConfirm = () => {
  const c = useContext(ConfirmCtx);
  if (!c) throw new Error('FeedbackProvider ausente');
  return c;
};
