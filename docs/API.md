# SATGest · API REST

La aplicación web usa esta misma API, sin endpoints ocultos, así que sirve también para integrar otros sistemas (contabilidad, ERP, tienda online, aplicaciones móviles).

## Convenciones

- **Base**: todas las rutas cuelgan de `/api`. Intercambian JSON (UTF-8), salvo las subidas de archivos (`multipart/form-data`) y las descargas (PDF, imágenes, Excel y CSV).
- **Fechas** en ISO 8601 (UTC). Los **importes** son números con 2 decimales y se calculan en el servidor; los totales que envíe un cliente se ignoran.
- **Identificadores**: cadenas `cuid`. Los números de documento (`SAT-2026-00001`, `PRE-2026-00001`, `F2026-00001`) los asigna el servidor.

### Autenticación y CSRF

1. `POST /api/auth/login` con `{ "email", "password" }`. La respuesta trae `{ user, csrfToken }` y deja la cookie de sesión `satgest_sid` (`HttpOnly`, `SameSite=Lax`, y `Secure` si `APP_URL` usa HTTPS).
2. Envíe la cookie en cada petición. Toda petición que modifique datos (`POST`, `PUT`, `PATCH`, `DELETE`) debe llevar además la cabecera `X-CSRF-Token: <csrfToken>`.
3. `GET /api/auth/me` devuelve el usuario y el token CSRF de la sesión en curso. `POST /api/auth/logout` cierra la sesión.

Ejemplo con `curl`:

```bash
curl -c cj.txt -H 'Content-Type: application/json' -d '{"email":"admin@su-dominio.es","password":"…"}' https://sat.su-dominio.es/api/auth/login
```

```bash
curl -b cj.txt -H 'X-CSRF-Token: <csrfToken>' -H 'Content-Type: application/json' -d '{"name":"Cliente S.L.","taxId":"B12345674","privacyAccepted":true}' https://sat.su-dominio.es/api/clients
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
- Las facturas emitidas no se pueden modificar (`409`).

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

Los listados de clientes, equipos, tickets, presupuestos, facturas, inventario y auditoría aceptan `export=csv` o `export=xlsx`: devuelven el listado completo con los filtros aplicados, sin paginar.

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

## Endpoints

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
| GET | `/api/portal/invoices` |  |
| GET | `/api/portal/invoices/:id/pdf` |  |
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
| POST | `/api/tickets/:id/part-requests` | `tech.work` o `tickets.view` |

### `/workshop`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/workshop/timer` |  |
| GET | `/api/workshop/summary` |  |
| GET | `/api/workshop/part-requests` | `tech.work` o `partRequests.manage` o `inventory.view` |
| PATCH | `/api/workshop/part-requests/:id` | `partRequests.manage` |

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

### `/invoices`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/invoices` | `invoices.view` |
| POST | `/api/invoices` | `invoices.view` + `invoices.create` |
| GET | `/api/invoices/:id` | `invoices.view` |
| PUT | `/api/invoices/:id` | `invoices.view` + `invoices.create` |
| DELETE | `/api/invoices/:id` | `invoices.view` + `invoices.create` |
| POST | `/api/invoices/:id/issue` | `invoices.view` + `invoices.issue` |
| POST | `/api/invoices/:id/send` | `invoices.view` + `invoices.create` o `invoices.issue` |
| POST | `/api/invoices/:id/rectify` | `invoices.view` + `invoices.issue` |
| POST | `/api/invoices/:id/payments` | `invoices.view` + `invoices.payments` |
| DELETE | `/api/invoices/:id/payments/:paymentId` | `invoices.view` + `invoices.issue` |
| GET | `/api/invoices/:id/pdf` | `invoices.view` |
| GET | `/api/invoices/:id/verifactu.xml` | `invoices.view` + `invoices.issue` |
| POST | `/api/invoices/verifactu/submit` | `invoices.view` + `invoices.issue` |

### `/inventory`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/inventory/products` | `inventory.view` |
| GET | `/api/inventory/categories` | `inventory.view` |
| GET | `/api/inventory/summary` | `inventory.view` |
| POST | `/api/inventory/products` | `inventory.manage` |
| GET | `/api/inventory/products/:id` | `inventory.view` |
| GET | `/api/inventory/products/:id/serials` | `inventory.view` |
| PATCH | `/api/inventory/products/:id` | `inventory.manage` |
| DELETE | `/api/inventory/products/:id` | `inventory.manage` |
| GET | `/api/inventory/movements` | `inventory.view` |
| POST | `/api/inventory/movements` | `inventory.movements` |
| GET | `/api/inventory/suppliers` | `suppliers.view` o `inventory.view` |
| POST | `/api/inventory/suppliers` | `suppliers.manage` |
| GET | `/api/inventory/suppliers/:id` | `suppliers.view` o `inventory.view` |
| PATCH | `/api/inventory/suppliers/:id` | `suppliers.manage` |
| DELETE | `/api/inventory/suppliers/:id` | `suppliers.manage` |

### `/warranties`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/warranties` | `tickets.view` |
| POST | `/api/warranties/:id/void` | `tickets.qc` o `tickets.update` |

### `/appointments`

| Método | Ruta | Permiso |
|---|---|---|
| GET | `/api/appointments` | `appointments.view` |
| POST | `/api/appointments` | `appointments.view` + `appointments.manage` |
| PATCH | `/api/appointments/:id` | `appointments.view` + `appointments.manage` |
| DELETE | `/api/appointments/:id` | `appointments.view` + `appointments.manage` |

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
| GET | `/api/reports/activity.pdf` | `reports.view` o `dashboard.financial` |
| GET | `/api/reports/billing.pdf` | `reports.view` o `dashboard.financial` + `dashboard.financial` |
| GET | `/api/reports/inventory.pdf` | `reports.view` o `dashboard.financial` + `inventory.view` |
| GET | `/api/reports/repairs` | `reports.view` o `dashboard.financial` |
| GET | `/api/reports/receivables` | `reports.view` o `dashboard.financial` + `dashboard.financial` |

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

