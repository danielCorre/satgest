/**
 * Cliente HTTP de la API REST. La sesión viaja en una cookie httpOnly; las peticiones
 * que modifican datos llevan además la cabecera X-CSRF-Token de la sesión.
 */
let csrfToken: string | null = null;
export const setCsrfToken = (t: string | null) => {
  csrfToken = t;
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();
/** Se invoca cuando la sesión caduca (401) para devolver al usuario al inicio de sesión. */
export const onUnauthorized = (fn: Listener) => {
  unauthorizedListeners.add(fn);
  return () => unauthorizedListeners.delete(fn);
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

async function request<T>(method: string, path: string, body?: unknown, opts: { silent401?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  const res = await fetch(`/api${path}`, {
    method,
    headers,
    credentials: 'same-origin',
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const ct = res.headers.get('content-type') ?? '';
  const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
  if (!res.ok) {
    const err = data?.error ?? {};
    if (res.status === 401 && !opts.silent401) unauthorizedListeners.forEach((fn) => fn());
    throw new ApiError(res.status, err.message ?? `Error ${res.status}`, err.code, err.details?.fields);
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, params?: Query, opts?: { silent401?: boolean }) => request<T>('GET', path + qs(params), undefined, opts),
  post: <T>(path: string, body: unknown = {}) => request<T>('POST', path, body),
  put: <T>(path: string, body: unknown = {}) => request<T>('PUT', path, body),
  patch: <T>(path: string, body: unknown = {}) => request<T>('PATCH', path, body),
  del: <T>(path: string, body?: unknown) => request<T>('DELETE', path, body),
  upload: <T>(path: string, files: File[], fields: Record<string, string> = {}, fieldName = 'files') => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    for (const f of files) fd.append(fieldName, f);
    return request<T>('POST', path, fd);
  },
};

/** URL de un fichero protegido (fotos, firmas): se sirve con la cookie de sesión. */
export const fileUrl = (id: string) => `/api/files/${id}`;

/**
 * Descarga un documento generado por la API (PDF, Excel, CSV) respetando la sesión.
 * Si `open` es true, los PDF se abren en una pestaña nueva para imprimir.
 */
export async function download(path: string, params?: Query, open = false) {
  const res = await fetch(`/api${path}${qs(params)}`, { credentials: 'same-origin' });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.error?.message ?? 'No se pudo generar el documento');
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') ?? '';
  const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd);
  const filename = decodeURIComponent(match?.[1] ?? match?.[2] ?? 'documento');
  const url = URL.createObjectURL(blob);
  if (open && blob.type === 'application/pdf') {
    const w = window.open(url, '_blank');
    if (!w) triggerDownload(url, filename);
  } else {
    triggerDownload(url, filename);
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function triggerDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}
