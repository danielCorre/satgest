# SATGest · API REST

La aplicación web usa esta misma API, sin endpoints ocultos, así que sirve también para integrar otros sistemas (gestión interna, formularios propios, aplicaciones móviles).

## Convenciones

- **Base**: todas las rutas cuelgan de `/api`. Intercambian JSON (UTF-8), salvo las subidas de archivos (`multipart/form-data`) y las descargas (PDF, imágenes, Excel y CSV).
- **Fechas** en ISO 8601 (UTC). Los **importes** son números con 2 decimales y se calculan en el servidor; los totales que envíe un cliente se ignoran.
- **Identificadores**: cadenas `cuid`. Los números de documento (`SAT-2026-00001`, `PRE-2026-00001`) los asigna el servidor.

### Autenticación y CSRF

1. `POST /api/auth/login` con `{ "email", "password" }`. La respuesta trae `{ user, csrfToken }` y deja la cookie de sesión `satgest_sid` (`HttpOnly`, `SameSite=Lax`, y `Secure` si `APP_URL` usa HTTPS).
2. Envíe la cookie en cada petición. Toda petición que modifique datos (`POST`, `PUT`, `PATCH`, `DELETE`) debe llevar además la cabecera `X-CSRF-Token: <csrfToken>`.
3. `GET /api/auth/me` devuelve el usuario y el token CSRF de la sesión en curso. `POST /api/auth/logout` cierra la sesión.

**Modo token** (web publicada en otro dominio, como GitHub Pages, o integraciones sin cookies): envíe `X-Auth-Mode: token` en el inicio de sesión. La respuesta incluye entonces `token` y no se crea cookie. Ese token se envía en cada petición como `Authorization: Bearer <token>`. En este modo no hace falta `X-CSRF-Token`, porque el navegador no añade la cabecera por su cuenta. La sesión caduca igual y `POST /api/auth/logout` la invalida.

Los navegadores solo pueden llamar a la API desde el origen de `APP_URL` y los de `CORS_ORIGINS` (CORS con `Authorization`, `X-CSRF-Token` y `X-Auth-Mode` permitidos).

Ejemplo con `curl`:

```bash
curl -c cj.txt -H 'Content-Type: application/json' -d '{"email":"admin@su-dominio.es","password":"…"}' https://sat.su-dominio.es/api/auth/login
```

```bash
curl -b cj.txt -H 'X-CSRF-Token: <csrfToken>' -H 'Content-Type: application/json' -d '{"name":"Cliente S.L.","taxId":"B12345674","privacyAccepted":true}' https://sat.su-dominio.es/api/clients
```

El mismo alta en modo token:

```bash
curl -H 'X-Auth-Mode: token' -H 'Content-Type: application/json' -d '{"email":"admin@su-dominio.es","password":"…"}' https://satgest-api.onrender.com/api/auth/login
```

```bash
curl -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' -d '{"name":"Cliente S.L.","taxId":"B12345674","privacyAccepted":true}' https://satgest-api.onrender.com/api/clients
```

Reglas de la sesión:

- Caduca por inactividad (`SESSION_IDLE_MINUTES`) y por duración máxima (`SESSION_ABSOLUTE_HOURS`).
- Si el usuario tiene `mustChangePassword`, solo puede consultar (`GET`) y cambiar su contraseña (`POST /api/auth/password`); cualquier otra modificación devuelve `403`.
- Tras 5 intentos fallidos la cuenta se bloquea 15 minutos (respuesta `423`, código `LOCKED`).

### Permisos

Cada ruta exige sesión y, salvo las de `/auth` y `/public`, un rol concreto:

- Las rutas de personal rechazan a los usuarios con rol Cliente (`403`).
- Las de `/portal` solo devuelven datos del cliente al que pertenece el usuario.
- La columna «Permiso» de la tabla de abajo indica el permiso exigido. `a o b` significa cualquiera de los dos, y `a + b` que se exigen ambos (el primero se aplica a todo el grupo).
- La asignación de permisos a roles está en `apps/api/src/lib/permissions.ts` y en [ARQUITECTURA.md](ARQUITECTURA.md#4-roles-y-permisos-rbac).

Algunas comprobaciones se hacen dentro de la ruta:

- En `/api/tickets/:id/…`, el trabajo técnico (ficha, tiempos, materiales, pruebas) exige `tech.work`. Un técnico solo puede trabajar en los tickets que tiene asignados.
- Los estados del ticket siguen la máquina de estados: cada transición indica qué roles pueden hacerla.

### Listados

Parámetros comunes:

| Parámetro | Valores |
|---|---|
| `page` | Desde 1 |
| `pageSize` | 1–200, por defecto 25 |
| `q` | Búsqueda de texto |
| `sort` / `dir` | Campo de orden; `asc` o `desc` |

Muchos listados admiten también filtros propios (`status`, `from`, `to`, `clientId`…). Varios valores de un mismo filtro van separados por comas (`?status=RECIBIDO,EN_DIAGNOSTICO`).

Respuesta:

```json
{ "items": [ … ], "total": 134, "page": 1, "pages": 6, "pageSize": 25 }
```

Los listados de clientes, equipos, tickets, presupuestos y auditoría aceptan `export=csv` o `export=xlsx`: devuelven el listado completo con los filtros aplicados, sin paginar.

### Errores

```json
{ "error": { "message": "Datos no válidos", "code": "BAD_REQUEST", "details": { "fields": { "email": "Correo no válido" } } } }
```

Los mensajes están en español y se pueden mostrar al usuario.

| Estado | Código | Cuándo |
|---|---|---|
| 400 | `BAD_REQUEST`, `BAD_JSON`, `UPLOAD` | Datos no válidos (detalle por campo en `details.fields`) |
| 401 | `UNAUTHORIZED` | Sin sesión o sesión caducada |
| 403 | `FORBIDDEN` | Sin permiso, token CSRF ausente o incorrecto, o cambio de contraseña pendiente |
| 404 | `NOT_FOUND` | No existe o no es visible para el usuario |
| 409 | `CONFLICT`, `DUPLICATE`, `FK` | Estado incompatible (p. ej. editar un presupuesto ya enviado) o duplicado |
| 413 | `TOO_LARGE` | Petición o archivo demasiado grande |
| 423 | `LOCKED` | Cuenta bloqueada temporalmente |
| 429 | `TOO_MANY` | Límite de peticiones superado |
| 500 | `INTERNAL` | Error interno (detalle en el registro del servidor) |

Límites de peticiones por IP:

| Ámbito | Límite |
|---|---|
| Inicio de sesión | 20 intentos fallidos cada 15 min |
| Rutas públicas | 60 peticiones cada 15 min |
| Envío del formulario de entrada de tickets | 10 envíos por hora |
| Recuperación de contraseña | 10 peticiones por hora |
| Resto de la API | 600 peticiones por minuto |

### Archivos

- **Subida**: `multipart/form-data` con el campo `files`, hasta 10 archivos de 15 MB. Se admiten JPG, PNG, WEBP y PDF; el tipo se detecta por el contenido, no por la extensión.
- **Fotos**: se reorientan, se limitan a 2000 px y se les quitan los metadatos EXIF.
- **Descarga**: siempre por `GET /api/files/:id`, que comprueba los permisos. No hay URLs públicas de archivos.

### Seguimiento público (sin sesión)

| Ruta | Para qué |
|---|---|
| `POST /api/public/track` con `{ "number": "SAT-2026-00001", "code": "<código del resguardo>" }` | Estado de la reparación |
| `POST /api/public/track/quotes/:quoteId/decision` | Aceptar o rechazar un presupuesto; queda registrado con la IP, la fecha y el nombre indicado |

Estas rutas exigen el número de ticket y el código de seguimiento en cada petición, y tienen su propio límite de peticiones.

### Entrada pública de tickets (sin sesión)

El personal con el permiso `intake.manage` crea enlaces en `/api/intake-links`. Cada enlace tiene un token aleatorio y la dirección pública `APP_URL/entrada/<token>`.

| Ruta | Para qué |
|---|---|
| `GET /api/public/intake/:token` | Nombre del formulario, texto de bienvenida, aviso de privacidad y tipos de equipo |
| `POST /api/public/intake/:token` | Envía una solicitud y devuelve `{ number, trackingCode }` |

Cuerpo del envío:

```json
{
  "name": "Lucía Ramos",
  "phone": "611 222 333",
  "email": "lucia@example.com",
  "categoryId": "<id de GET /api/public/intake/:token>",
  "brand": "HP",
  "model": "Pavilion 15",
  "serialNumber": null,
  "problemDescription": "La pantalla parpadea y se apaga al rato",
  "accessories": "Cargador",
  "acceptPrivacy": true
}
```

Comportamiento:

- `acceptPrivacy` es obligatorio. El campo `website` debe llegar vacío: es una trampa para envíos automáticos.
- Se reutiliza la ficha de un cliente solo si coinciden a la vez el correo y el teléfono. Si no, se da de alta una ficha nueva.
- Se crea el equipo y el ticket en `RECIBIDO`, con el técnico, la prioridad y la sucursal del enlace, y con `intakeLinkId`.
- Se avisa en la aplicación a recepción, a los responsables y al técnico asignado.
- Si el remitente indicó un correo, recibe la plantilla `SOLICITUD_RECIBIDA` con el número y el código de seguimiento.
- Un enlace desactivado, caducado o cuya dirección se ha cambiado responde `404`.

Para listar los tickets llegados por un enlace: `GET /api/tickets?intakeLinkId=<id>`; con `intakeLinkId=any`, los de todos los enlaces.

## Endpoints

Permiso: el que exige la ruta además de tener sesión (las rutas de personal requieren además un rol de personal).

### `/auth`

| Método | Ruta | Permiso |
|---|---|---|
| POST | `/api/auth/login` |  |
| POST | `/api/auth/logout` |  |
| GET | `/api/auth/me` |  |
| POST | `/api/auth/password` |  |
| PATCH | `/api/auth/profile` |  |
| GET | `/api/auth/sessions` |  |
| DELETE | `/api/auth/sessions/:id` |  |
| POST | `/api/auth/forgot-password` |  |
| GET | `/api/auth/token/:token` |  |
| POST | `/api/auth/reset-password` |  |

### `/public/intake`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/public/intake/:token` |  |
| POST | `/api/public/intake/:token` |  |

### `/public`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/public/company` |  |
| GET | `/api/public/logo` |  |
| POST | `/api/public/track` |  |
| GET | `/api/public/track/quotes/:quoteId/pdf` |  |
| POST | `/api/public/track/quotes/:quoteId/viewed` |  |
| POST | `/api/public/track/quotes/:quoteId/decision` |  |
| POST | `/api/public/track/messages` |  |

### `/files`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/files/:id` |  |
| PATCH | `/api/files/:id` |  |
| DELETE | `/api/files/:id` |  |

### `/notifications`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/notifications` |  |
| POST | `/api/notifications/:id/read` |  |
| POST | `/api/notifications/read-all` |  |

### `/portal`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/portal/summary` |  |
| GET | `/api/portal/tickets` |  |
| GET | `/api/portal/tickets/:id` |  |
| POST | `/api/portal/tickets/:id/messages` |  |
| GET | `/api/portal/devices` |  |
| GET | `/api/portal/quotes` |  |
| GET | `/api/portal/quotes/:id/pdf` |  |
| POST | `/api/portal/quotes/:id/viewed` |  |
| POST | `/api/portal/quotes/:id/decision` |  |
| PATCH | `/api/portal/preferences` |  |

### `/users`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/users/technicians` |  |
| GET | `/api/users/staff` |  |
| GET | `/api/users` | `users.manage` |
| POST | `/api/users` | `users.manage` |
| GET | `/api/users/:id` | `users.manage` |
| PATCH | `/api/users/:id` | `users.manage` |
| POST | `/api/users/:id/reset-password` | `users.manage` |
| POST | `/api/users/:id/unlock` | `users.manage` |
| DELETE | `/api/users/:id/sessions` | `users.manage` |

### `/settings`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/settings/company` |  |
| PATCH | `/api/settings/company` | `settings.manage` |
| POST | `/api/settings/company/logo` | `settings.manage` |
| DELETE | `/api/settings/company/logo` | `settings.manage` |
| GET | `/api/settings/tax-rates` |  |
| POST | `/api/settings/tax-rates` | `settings.manage` |
| PATCH | `/api/settings/tax-rates/:id` | `settings.manage` |
| GET | `/api/settings/device-categories` |  |
| POST | `/api/settings/device-categories` | `settings.manage` |
| PATCH | `/api/settings/device-categories/:id` | `settings.manage` |
| DELETE | `/api/settings/device-categories/:id` | `settings.manage` |
| GET | `/api/settings/branches` |  |
| POST | `/api/settings/branches` | `settings.manage` |
| PATCH | `/api/settings/branches/:id` | `settings.manage` |
| GET | `/api/settings/departments` |  |
| POST | `/api/settings/departments` | `settings.manage` |
| PATCH | `/api/settings/departments/:id` | `settings.manage` |
| GET | `/api/settings/templates` | `templates.manage` |
| PATCH | `/api/settings/templates/:id` | `templates.manage` |
| POST | `/api/settings/templates/:id/reset` | `templates.manage` |
| GET | `/api/settings/integrations` | `settings.manage` |
| POST | `/api/settings/integrations/test-email` | `settings.manage` |

### `/clients`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/clients` | `clients.view` |
| POST | `/api/clients` | `clients.create` |
| GET | `/api/clients/:id` | `clients.view` |
| PATCH | `/api/clients/:id` | `clients.update` |
| DELETE | `/api/clients/:id` | `clients.delete` |
| POST | `/api/clients/:id/anonymize` | `clients.delete` |
| GET | `/api/clients/:id/data-export` | `clients.delete` |
| POST | `/api/clients/:id/portal-users` | `clients.portal` |
| POST | `/api/clients/:id/portal-users/:userId/resend` | `clients.portal` |
| PATCH | `/api/clients/:id/portal-users/:userId` | `clients.portal` |

### `/devices`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/devices` | `devices.view` |
| GET | `/api/devices/lookup` | `devices.view` |
| POST | `/api/devices` | `devices.create` |
| GET | `/api/devices/:id` | `devices.view` |
| PATCH | `/api/devices/:id` | `devices.update` |
| DELETE | `/api/devices/:id` | `devices.delete` |
| POST | `/api/devices/:id/photos` | `devices.update` o `devices.create` |
| GET | `/api/devices/:id/label.pdf` | `devices.view` |

### `/tickets`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/tickets` | `tickets.view` |
| GET | `/api/tickets/board` | `tickets.view` |
| GET | `/api/tickets/by-number/:number` | `tickets.view` |
| POST | `/api/tickets` | `tickets.create` |
| GET | `/api/tickets/:id` | `tickets.view` |
| PATCH | `/api/tickets/:id` | `tickets.update` o `tech.work` |
| POST | `/api/tickets/:id/status` | `tickets.view` |
| POST | `/api/tickets/:id/assign` | `tickets.assign` |
| POST | `/api/tickets/:id/accept` | `tech.work` |
| POST | `/api/tickets/:id/qc` | `tickets.qc` |
| POST | `/api/tickets/:id/deliver` | `tickets.deliver` |
| POST | `/api/tickets/:id/notes` | `tickets.update` o `tech.work` |
| POST | `/api/tickets/:id/attachments` | `tickets.update` o `tech.work` |
| POST | `/api/tickets/:id/reception-signature` | `tickets.create` o `tickets.update` |
| GET | `/api/tickets/:id/access-code` | `tickets.accessCode.view` o `tickets.accessCode.manage` |
| PUT | `/api/tickets/:id/access-code` | `tickets.accessCode.manage` |
| DELETE | `/api/tickets/:id/access-code` | `tickets.accessCode.manage` o `tech.work` |
| POST | `/api/tickets/:id/messages` | `tickets.update` o `tech.work` |
| POST | `/api/tickets/:id/messages/read` | `tickets.view` |
| GET | `/api/tickets/:id/receipt.pdf` | `tickets.view` |
| GET | `/api/tickets/:id/label.pdf` | `tickets.view` |
| GET | `/api/tickets/:id/delivery.pdf` | `tickets.view` |
| GET | `/api/tickets/:id/report.pdf` | `tickets.view` |

### `/tickets`

| Método | Ruta | Permiso |
|---|---|---|
| PUT | `/api/tickets/:id/report` | `tech.work` o `tickets.view` |
| POST | `/api/tickets/:id/comments` | `tech.work` o `tickets.view` |
| POST | `/api/tickets/:id/tests` | `tech.work` o `tickets.view` |
| DELETE | `/api/tickets/:id/tests/:testId` | `tech.work` o `tickets.view` |
| POST | `/api/tickets/:id/time/start` | `tech.work` o `tickets.view` |
| POST | `/api/tickets/:id/time/stop` | `tech.work` o `tickets.view` |
| POST | `/api/tickets/:id/time` | `tech.work` o `tickets.view` |
| DELETE | `/api/tickets/:id/time/:entryId` | `tech.work` o `tickets.view` |
| POST | `/api/tickets/:id/materials` | `tech.work` o `tickets.view` |
| DELETE | `/api/tickets/:id/materials/:materialId` | `tech.work` o `tickets.view` |

### `/workshop`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/workshop/timer` |  |
| GET | `/api/workshop/summary` |  |

### `/quotes`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/quotes` | `quotes.view` |
| POST | `/api/quotes` | `quotes.view` + `quotes.create` |
| GET | `/api/quotes/:id` | `quotes.view` |
| PUT | `/api/quotes/:id` | `quotes.view` + `quotes.create` |
| POST | `/api/quotes/:id/send` | `quotes.view` + `quotes.send` |
| POST | `/api/quotes/:id/decision` | `quotes.view` + `quotes.decide` |
| POST | `/api/quotes/:id/reopen` | `quotes.view` + `quotes.create` |
| POST | `/api/quotes/:id/duplicate` | `quotes.view` + `quotes.create` |
| DELETE | `/api/quotes/:id` | `quotes.view` + `quotes.create` |
| GET | `/api/quotes/:id/pdf` | `quotes.view` |

### `/warranties`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/warranties` | `tickets.view` |
| POST | `/api/warranties/:id/void` | `tickets.qc` o `tickets.update` |

### `/intake-links`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/intake-links` | `intake.manage` |
| POST | `/api/intake-links` | `intake.manage` |
| PATCH | `/api/intake-links/:id` | `intake.manage` |
| POST | `/api/intake-links/:id/regenerate` | `intake.manage` |
| DELETE | `/api/intake-links/:id` | `intake.manage` |
| GET | `/api/intake-links/:id/qr.svg` | `intake.manage` |

### `/communications`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/communications/messages` | `communications.view` |
| POST | `/api/communications/messages/:id/resend` | `communications.view` |

### `/dashboard`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/dashboard` | `dashboard.view` |
| GET | `/api/dashboard/worklists` | `dashboard.view` |

### `/reports`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/reports/activity.pdf` | `reports.view` |
| GET | `/api/reports/repairs` | `reports.view` |

### `/search`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/search` |  |

### `/audit`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/audit/entity/:entity/:id` | `audit.view` |
| GET | `/api/audit` | `audit.view` |

### `/backups`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/backups` | `backups.manage` |
| POST | `/api/backups` | `backups.manage` |
| GET | `/api/backups/:id/download` | `backups.manage` |
| DELETE | `/api/backups/:id` | `backups.manage` |
