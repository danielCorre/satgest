/**
 * Cliente HTTP de la API REST.
 *
 * - Misma web y API (o mismo sitio): la sesión viaja en una cookie httpOnly y las peticiones
 *   que modifican datos llevan además la cabecera X-CSRF-Token.
 * - Web en otro dominio (GitHub Pages, VITE_API_URL): los navegadores bloquean las cookies de
 *   terceros, así que la sesión se guarda en este navegador y se envía en «Authorization: Bearer».
 */
const API_ORIGIN = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').trim().replace(/\/+$/, '');
/** Prefijo de todas las rutas de la API. */
export const API_BASE = `${API_ORIGIN}/api`;
const crossOrigin = !!API_ORIGIN && (typeof window === 'undefined' || new URL(API_ORIGIN, window.location.href).origin !== window.location.origin);
const AUTH_MODE: 'cookie' | 'token' = ((import.meta.env.VITE_AUTH_MODE as string | undefined) ?? (crossOrigin ? 'token' : 'cookie')) === 'token' ? 'token' : 'cookie';
const TOKEN_KEY = 'satgest_session';
/** Cómo viaja la sesión: cookie (misma web) o token en cabecera (web en otro dominio). */
export const authMode = AUTH_MODE;

/** URL absoluta de una ruta de la API (para recursos públicos como el logotipo). */
export const apiUrl = (path: string) => `${API_BASE}${path}`;

let sessionToken: string | null = AUTH_MODE === 'token' ? localStorage.getItem(TOKEN_KEY) : null;
export const setSessionToken = (t: string | null | undefined) => {
  if (AUTH_MODE !== 'token') return;
  sessionToken = t ?? null;
  if (sessionToken) localStorage.setItem(TOKEN_KEY, sessionToken);
  else localStorage.removeItem(TOKEN_KEY);
};

function authHeaders(): Record<string, string> {
  const h: Record<string, string> = {};
  if (AUTH_MODE === 'token') {
    h['X-Auth-Mode'] = 'token';
    if (sessionToken) h.Authorization = `Bearer ${sessionToken}`;
  }
  return h;
}
const credentials: RequestCredentials = crossOrigin ? 'include' : 'same-origin';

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
  const headers: Record<string, string> = { Accept: 'application/json', ...authHeaders() };
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    credentials,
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

/** Ruta (relativa a la API) de un fichero protegido: fotos, firmas, documentos adjuntos. */
export const filePath = (id: string) => `/files/${id}`;

/** Descarga con la sesión un recurso protegido y devuelve su contenido. */
export async function fetchBlob(path: string, params?: Query): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(`${API_BASE}${path}${qs(params)}`, { credentials, headers: authHeaders() });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    if (res.status === 401) unauthorizedListeners.forEach((fn) => fn());
    throw new ApiError(res.status, data?.error?.message ?? 'No se pudo obtener el documento');
  }
  const blob = await res.blob();
  const cd = res.headers.get('content-disposition') ?? '';
  const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(cd);
  return { blob, filename: decodeURIComponent(match?.[1] ?? match?.[2] ?? 'documento') };
}

/**
 * Descarga un documento generado por la API (PDF, Excel, CSV) respetando la sesión.
 * Si `open` es true, los PDF se abren en una pestaña nueva para imprimir.
 */
export async function download(path: string, params?: Query, open = false) {
  // La pestaña se abre antes de la descarga para que el navegador no la bloquee como ventana emergente.
  const tab = open ? window.open('', '_blank') : null;
  try {
    const { blob, filename } = await fetchBlob(path, params);
    const url = URL.createObjectURL(blob);
    const viewable = blob.type === 'application/pdf' || blob.type.startsWith('image/') || blob.type === 'text/plain';
    if (tab && viewable) tab.location.href = url;
    else {
      tab?.close();
      triggerDownload(url, filename);
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}

/** Abre en una pestaña nueva un documento protegido (PDF, imagen) usando la sesión. */
export async function openDocument(path: string, params?: Query) {
  // Con cookie de sesión el navegador puede abrir directamente la dirección de la API.
  if (AUTH_MODE === 'cookie') {
    window.open(`${API_BASE}${path}${qs(params)}`, '_blank', 'noopener');
    return;
  }
  return download(path, params, true);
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
