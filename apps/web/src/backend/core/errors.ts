/** Error con código HTTP equivalente, para que la interfaz trate igual cualquier fallo. */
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

export const badRequest = (msg: string, fields?: Record<string, string>) => new ApiError(400, msg, 'BAD_REQUEST', fields);
export const unauthorized = (msg = 'Sesión no válida o caducada') => new ApiError(401, msg, 'UNAUTHORIZED');
export const forbidden = (msg = 'No tiene permisos para realizar esta acción') => new ApiError(403, msg, 'FORBIDDEN');
/** Sustantivos femeninos usados con notFound(), para concordar el participio. */
const FEMININE = new Set(['Solicitud', 'Plantilla', 'Garantía', 'Copia de seguridad', 'Sede', 'Categoría', 'Comunicación']);
export const notFound = (what = 'Recurso') => new ApiError(404, `${what} no ${FEMININE.has(what) ? 'encontrada' : 'encontrado'}`, 'NOT_FOUND');
export const conflict = (msg: string) => new ApiError(409, msg, 'CONFLICT');
export const tooMany = (msg = 'Demasiados intentos. Inténtelo más tarde.') => new ApiError(429, msg, 'TOO_MANY');

/** Traduce los errores de Firebase a mensajes comprensibles. */
export function fromFirebase(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  const code = (err as { code?: string })?.code ?? '';
  const message = (err as { message?: string })?.message ?? '';
  // Proyecto de Firebase a medio configurar: se explica qué falta en la consola.
  if (code === 'not-found' && /database .* does not exist/i.test(message)) {
    return new ApiError(503, 'La base de datos de Firestore todavía no está creada en el proyecto de Firebase. Créela en la consola de Firebase: Firestore Database → Crear base de datos (ubicación en Europa).', 'DB_MISSING');
  }
  const map: Record<string, [number, string]> = {
    'permission-denied': [403, 'No tiene permisos para realizar esta acción'],
    'not-found': [404, 'El registro no existe'],
    unavailable: [503, 'No hay conexión con el servidor de datos. Revise su conexión a Internet.'],
    'deadline-exceeded': [503, 'El servidor de datos no ha respondido a tiempo. Inténtelo de nuevo.'],
    aborted: [409, 'Otro usuario ha modificado los datos a la vez. Inténtelo de nuevo.'],
    'failed-precondition': [409, 'Otro usuario ha modificado los datos a la vez. Recargue la página.'],
    'resource-exhausted': [429, 'Se ha alcanzado el límite gratuito de uso de Firebase por hoy. Vuelva a intentarlo mañana.'],
    unauthenticated: [401, 'Sesión no válida o caducada'],
    'auth/invalid-credential': [401, 'Correo o contraseña incorrectos'],
    'auth/wrong-password': [401, 'Correo o contraseña incorrectos'],
    'auth/user-not-found': [401, 'Correo o contraseña incorrectos'],
    'auth/invalid-email': [400, 'Correo electrónico no válido'],
    'auth/user-disabled': [403, 'Usuario desactivado'],
    'auth/too-many-requests': [429, 'Demasiados intentos. Espere unos minutos o restablezca la contraseña.'],
    'auth/email-already-in-use': [409, 'Ya existe una cuenta con ese correo electrónico'],
    'auth/weak-password': [400, 'La contraseña es demasiado débil'],
    'auth/requires-recent-login': [401, 'Por seguridad, cierre sesión y vuelva a entrar antes de hacer este cambio'],
    'auth/network-request-failed': [503, 'No hay conexión con el servidor. Revise su conexión a Internet.'],
    'auth/missing-password': [400, 'Indique la contraseña'],
    'auth/configuration-not-found': [503, 'Firebase Authentication no está activado en el proyecto. En la consola: Authentication → Comenzar, y active Correo electrónico/contraseña.'],
    'auth/operation-not-allowed': [503, 'El acceso con correo y contraseña no está activado en Firebase. Actívelo en la consola: Authentication → Método de acceso → Correo electrónico/contraseña.'],
    'auth/unauthorized-domain': [503, 'Este dominio no está autorizado en Firebase. Añádalo en la consola: Authentication → Configuración → Dominios autorizados.'],
    'auth/unauthorized-continue-uri': [503, 'Este dominio no está autorizado en Firebase. Añádalo en la consola: Authentication → Configuración → Dominios autorizados.'],
  };
  const hit = map[code];
  if (hit) return new ApiError(hit[0], hit[1], code);
  console.error(err);
  return new ApiError(500, err instanceof Error && err.message ? `Error inesperado: ${err.message}` : 'Error inesperado', 'INTERNAL');
}
