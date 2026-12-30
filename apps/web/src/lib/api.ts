/**
 * Acceso a los datos desde las pantallas.
 *
 * Mantiene la forma de la antigua API REST (api.get('/tickets/123')…), pero cada petición la
 * atiende el backend que se ejecuta en el navegador sobre Firebase (src/backend). Así las
 * pantallas no dependen de cómo se guardan los datos.
 */
import { ApiError, FileResult } from '../backend';
import { getBackend } from './backend';

export { ApiError };

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
/** Se invoca cuando la sesión caduca o se cierra para devolver al usuario al inicio de sesión. */
export const onUnauthorized = (fn: Listener) => {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
};
const REASON_KEY = 'satgest.motivoSalida';
/** Motivo del último cierre de sesión automático (inactividad, permisos…), para la pantalla de acceso. */
export function takeLogoutReason(): string | null {
  try {
    const r = sessionStorage.getItem(REASON_KEY);
    sessionStorage.removeItem(REASON_KEY);
    return r;
  } catch {
    return null;
  }
}
let wired = false;
const wire = () => {
  if (wired) return;
  wired = true;
  getBackend().onUnauthorized((reason) => {
    try {
      if (reason) sessionStorage.setItem(REASON_KEY, reason);
    } catch {
      /* almacenamiento no disponible */
    }
    unauthorizedListeners.forEach((fn) => fn());
  });
};

export type Query = Record<string, string | number | boolean | null | undefined | string[]>;

export function qs(params?: Query) {
  if (!params) return '';
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0)) continue;
    sp.set(k, Array.isArray(v) ? v.join(',') : String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

const toApiError = (e: unknown) =>
  e instanceof ApiError ? e : new ApiError(500, e instanceof Error && e.message ? e.message : 'Error inesperado', 'INTERNAL');

async function request<T>(method: string, path: string, body?: unknown, opts: { silent401?: boolean } = {}): Promise<T> {
  wire();
  try {
    return (await getBackend().request(method, path, body)) as T;
  } catch (e) {
    const err = toApiError(e);
    if (err.status === 401 && !opts.silent401) unauthorizedListeners.forEach((fn) => fn());
    throw err;
  }
}

export const api = {
  get: <T>(path: string, params?: Query, opts?: { silent401?: boolean }) => request<T>('GET', path + qs(params), undefined, opts),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown = {}) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown = {}) => request<T>('PATCH', path, body),
  del: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
  /** Envío de archivos: el backend los recibe tal cual ({ files, fields }). */
  upload: <T>(path: string, files: File[], fields: Record<string, string> = {}, _fieldName = 'files') => request<T>('POST', path, { files, fields }),
};

/** Ruta de un archivo guardado: fotos, firmas, documentos adjuntos. */
export const filePath = (id: string) => `/files/${id}`;

/** Obtiene un documento o archivo (PDF, imagen, Excel…) generado o guardado por el backend. */
export async function fetchBlob(path: string, params?: Query, method: 'GET' | 'POST' = 'GET', body?: unknown): Promise<{ blob: Blob; filename: string }> {
  const r = await request<unknown>(method, path + qs(params), body);
  if (!(r instanceof FileResult)) throw new ApiError(500, 'La respuesta no es un documento');
  return { blob: r.blob, filename: r.filename };
}

/**
 * Descarga un documento (PDF, Excel, CSV). Si `open` es true, los PDF se abren en una pestaña
 * nueva para imprimir.
 */
export async function download(path: string, params?: Query, open = false, method: 'GET' | 'POST' = 'GET', body?: unknown) {
  // La pestaña se abre antes de generar el documento para que el navegador no la bloquee.
  const tab = open ? window.open('', '_blank') : null;
  try {
    const { blob, filename } = await fetchBlob(path, params, method, body);
    const url = URL.createObjectURL(blob);
    const viewable = blob.type === 'application/pdf' || blob.type.startsWith('image/') || blob.type === 'text/plain';
    if (tab && viewable) {
      tab.location.href = url;
      tab.document.title = filename;
    } else {
      tab?.close();
      triggerDownload(url, filename);
    }
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}

/** Abre en una pestaña nueva un documento (PDF, imagen). */
export const openDocument = (path: string, params?: Query) => download(path, params, true);

function triggerDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Avisa cuando otros usuarios cambian datos (para refrescar las listas). */
export const onDataChange = (fn: (what: string) => void) => getBackend().onChange(fn);
export const onProcessorError = (fn: (msg: string) => void) => getBackend().onProcessorError(fn);

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}
