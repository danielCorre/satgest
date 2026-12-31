import type { Ctx, Profile } from './context';
import { forbidden, fromFirebase, notFound, unauthorized } from './errors';
import { hasPermission, type Permission } from './permissions';

/** Archivo devuelto por una ruta (PDF, CSV, imagen…). */
export class FileResult {
  constructor(
    public blob: Blob,
    public filename: string,
  ) {}
}

export type Access = 'public' | 'auth' | 'staff' | 'client';

export interface Req<B = any> {
  ctx: Ctx;
  params: Record<string, string>;
  query: Record<string, string>;
  body: B;
  /** Usuario con sesión (no nulo salvo en rutas públicas). */
  user: Profile;
}

type Handler = (req: Req) => unknown;

interface Route {
  method: string;
  re: RegExp;
  keys: string[];
  access: Access;
  perms: Permission[];
  handler: Handler;
}

/**
 * Enrutador en el navegador: mantiene la forma de la antigua API REST (GET /tickets/:id…)
 * para que las pantallas no dependan de cómo se guardan los datos. La seguridad real la
 * imponen las reglas de Firestore; estas comprobaciones dan mensajes claros a la interfaz.
 */
export class Router {
  private routes: Route[] = [];

  add(method: string, path: string, opts: { access?: Access; perms?: Permission[] }, handler: Handler) {
    const keys: string[] = [];
    const re = new RegExp(
      `^${path.replace(/\/:(\w+)/g, (_m, k: string) => {
        keys.push(k);
        return '/([^/]+)';
      })}$`,
    );
    this.routes.push({ method, re, keys, access: opts.access ?? (opts.perms?.length ? 'staff' : 'auth'), perms: opts.perms ?? [], handler });
  }

  get = (path: string, opts: { access?: Access; perms?: Permission[] }, h: Handler) => this.add('GET', path, opts, h);
  post = (path: string, opts: { access?: Access; perms?: Permission[] }, h: Handler) => this.add('POST', path, opts, h);
  put = (path: string, opts: { access?: Access; perms?: Permission[] }, h: Handler) => this.add('PUT', path, opts, h);
  patch = (path: string, opts: { access?: Access; perms?: Permission[] }, h: Handler) => this.add('PATCH', path, opts, h);
  delete = (path: string, opts: { access?: Access; perms?: Permission[] }, h: Handler) => this.add('DELETE', path, opts, h);

  async dispatch(ctx: Ctx, method: string, url: string, body: unknown): Promise<unknown> {
    const [pathname, search = ''] = url.split('?');
    const path = pathname!.replace(/\/+$/, '') || '/';
    let route: Route | undefined;
    let m: RegExpExecArray | null = null;
    for (const r of this.routes) {
      if (r.method !== method) continue;
      m = r.re.exec(path);
      if (m) {
        route = r;
        break;
      }
    }
    if (!route || !m) throw notFound('Ruta');
    const params = Object.fromEntries(route.keys.map((k, i) => [k, decodeURIComponent(m![i + 1]!)]));
    const query = Object.fromEntries(new URLSearchParams(search));

    const user = ctx.user;
    if (route.access !== 'public') {
      if (!user) throw unauthorized();
      if (route.access === 'staff' && user.role === 'CLIENTE') throw forbidden();
      if (route.access === 'client' && user.role !== 'CLIENTE') throw forbidden('Acceso exclusivo para clientes');
      if (route.perms.length && !route.perms.some((p) => hasPermission(user.role, p))) throw forbidden();
    }
    try {
      const result = await route.handler({ ctx, params, query, body, user: user! });
      if (result instanceof FileResult) return result;
      // Copia profunda, como si viniera de la red (y fechas en ISO).
      return result === undefined ? { ok: true } : JSON.parse(JSON.stringify(result));
    } catch (e) {
      throw fromFirebase(e);
    }
  }
}

/** ¿Tiene el usuario alguno de los permisos? */
export const can = (user: Profile | null, ...perms: Permission[]) => !!user && perms.some((p) => hasPermission(user.role, p));
