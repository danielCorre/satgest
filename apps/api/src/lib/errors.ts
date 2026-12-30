export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (msg: string, details?: unknown) => new HttpError(400, msg, 'BAD_REQUEST', details);
export const unauthorized = (msg = 'Sesión no válida o caducada') => new HttpError(401, msg, 'UNAUTHORIZED');
export const forbidden = (msg = 'No tiene permisos para realizar esta acción') => new HttpError(403, msg, 'FORBIDDEN');
/** Sustantivos femeninos usados con notFound(), para concordar el participio. */
const FEMININE = new Set(['Factura', 'Solicitud', 'Plantilla', 'Garantía', 'Copia de seguridad', 'Cita']);
export const notFound = (what = 'Recurso') => new HttpError(404, `${what} no ${FEMININE.has(what) ? 'encontrada' : 'encontrado'}`, 'NOT_FOUND');
export const conflict = (msg: string, details?: unknown) => new HttpError(409, msg, 'CONFLICT', details);
export const tooMany = (msg = 'Demasiados intentos. Inténtelo más tarde.') => new HttpError(429, msg, 'TOO_MANY');
