# SATGest — Arquitectura del sistema

Sistema integral de ticketing y gestión de reparaciones para un Servicio de Asistencia Técnica (SAT)
de sistemas informáticos y electrónicos.

## 1. Visión general

```
┌──────────────────────────────┐        ┌──────────────────────────────────────────┐
│  Frontend (apps/web)         │  HTTPS │  Backend API REST (apps/api)             │
│  React 19 + Vite + Tailwind  │ ─────► │  Node.js 22 + Express 5 + TypeScript     │
│  ─ Panel administración      │  JSON  │  ─ Autenticación por sesión (cookie)     │
│  ─ Recepción / atención      │ cookie │  ─ RBAC (roles + permisos) en cada ruta  │
│  ─ Taller (técnicos)         │        │  ─ Validación de entrada con Zod         │
│  ─ Seguimiento (kanban)      │        │  ─ Generación PDF / QR / Excel / CSV     │
│  ─ Portal del cliente        │        │  ─ Notificaciones (email, app, WhatsApp) │
│  ─ Consulta pública          │        │  ─ Planificador de tareas internas       │
└──────────────────────────────┘        │  ─ Auditoría y copias de seguridad       │
                                        └───────────────┬──────────────┬───────────┘
                                                        │ Prisma 7     │ Storage driver
                                                        ▼              ▼
                                        ┌────────────────────┐  ┌─────────────────────┐
                                        │ PostgreSQL 16      │  │ Almacenamiento      │
                                        │ (base de datos     │  │ privado (disco o S3)│
                                        │  centralizada)     │  │ fotos, firmas, docs │
                                        └────────────────────┘  └─────────────────────┘
```

* **Frontend, backend y base de datos separados.** El frontend es una SPA que solo habla con la API
  (`/api/*`). En producción la API puede servir el frontend compilado (un único contenedor) o
  ponerse detrás de un proxy inverso (Nginx, Traefik).
* **API REST versionable** (`/api/...`) documentada en `docs/API.md`, apta para integraciones
  futuras (contabilidad, ERP, tienda online, app móvil).
* **Base de datos única** compartida por todos los módulos con integridad referencial.
* **Monorepo** con `npm workspaces`: `apps/api` y `apps/web`.

## 2. Backend: estructura modular

```
apps/api/
  prisma/schema.prisma        Modelo de datos
  prisma/migrations/          Migraciones SQL versionadas
  prisma/seed.ts              Datos iniciales obligatorios (configuración, administrador, plantillas)
  prisma/seed-demo.ts         Datos de demostración (opcional, solo entornos de prueba)
  src/
    config/env.ts             Configuración validada (Zod) desde variables de entorno
    lib/                      Infraestructura transversal
      prisma.ts               Cliente de base de datos
      crypto.ts               Cifrado AES-256-GCM, tokens, hashes
      password.ts             Argon2id
      money.ts                Cálculo de importes en céntimos (sin errores de coma flotante)
      numbering.ts            Contadores correlativos atómicos (tickets, presupuestos, facturas)
      storage/                Almacenamiento privado (driver local y S3)
      pdf/                    Documentos PDF (resguardo, etiqueta, presupuesto, factura, informes)
      mailer.ts, whatsapp.ts  Canales de comunicación
      audit.ts                Registro de auditoría
      export.ts               Exportación Excel/CSV
    middleware/               Sesión, CSRF, RBAC, errores, límites de peticiones
    modules/<módulo>/         Rutas + servicios por dominio
      auth, users, branches, settings, clients, devices, tickets, technical,
      quotes, inventory, invoices, notifications, portal, public, dashboard,
      reports, search, appointments, warranties, audit, backups, files
    jobs/scheduler.ts         Tareas periódicas (caducidad de presupuestos, retrasos,
                              borrado de códigos de acceso, reintento de envíos, copias)
```

Cada módulo expone un `Router` de Express. Las rutas declaran el permiso necesario
(`requirePermission('tickets.update')`) y validan cuerpo y parámetros con Zod antes de llegar
al servicio. La lógica de negocio (máquina de estados, totales, numeración, stock) vive en los
servicios, nunca en el frontend.

## 3. Frontend: estructura

```
apps/web/src/
  api/            Cliente HTTP (fetch + CSRF + manejo de errores)
  auth/           Contexto de sesión y comprobación de permisos (can('...'))
  components/ui/  Sistema de diseño: Button, Input, Select, Modal, DataTable, Badge, Tabs...
  components/layout/  Menú lateral, cabecera con buscador global, notificaciones, perfil
  features/       Páginas por módulo (clients, devices, tickets, workshop, quotes, ...)
  portal/         Portal del cliente y consulta pública
  lib/            Formateo (moneda, fechas), etiquetas y colores de estados
```

* React Query para caché y sincronización con la API (refresco periódico del dashboard
  y notificaciones).
* La interfaz oculta lo que el rol no puede hacer, pero **la autorización real siempre se
  aplica en el backend**.

## 4. Roles y permisos (RBAC)

| Permiso / Rol                               | Admin | Recepción | Técnico | Resp. técnico | Cliente |
|---------------------------------------------|:-----:|:---------:|:-------:|:-------------:|:-------:|
| Clientes: ver                               | ✔ | ✔ | ✔ | ✔ | sus datos |
| Clientes: crear y editar                    | ✔ | ✔ |   |   | perfil propio |
| Clientes: dar acceso al portal              | ✔ | ✔ |   |   |   |
| Clientes: eliminar / anonimizar (RGPD)      | ✔ |   |   |   |   |
| Equipos: ver / editar                       | ✔ | ✔ | ✔ | ✔ | propios (ver) |
| Equipos: crear                              | ✔ | ✔ |   | ✔ |   |
| Reparaciones: ver                           | todas | todas | asignadas y sin asignar | todas | propias |
| Reparaciones: crear, editar, cancelar       | ✔ | ✔ |   | ✔ |   |
| Asignar técnicos                            | ✔ |   |   | ✔ |   |
| Trabajo técnico (ficha, tiempos, materiales, pruebas, solicitudes de repuestos) | ✔ |   | asignadas | ✔ |   |
| Control de calidad                          | ✔ |   |   | ✔ |   |
| Código de acceso del equipo: consultar      | ✔ | ✔ | solo si es el asignado | ✔ |   |
| Entrega con firma                           | ✔ | ✔ |   | ✔ |   |
| Presupuestos: crear borrador                | ✔ | ✔ | ✔ | ✔ |   |
| Presupuestos: enviar y registrar decisión   | ✔ | ✔ |   | ✔ | aprobar / rechazar los suyos |
| Facturas: ver, crear borrador, cobros       | ✔ | ✔ |   |   | descargar las suyas |
| Facturas: emitir, rectificar, anular cobros | ✔ |   |   |   |   |
| Inventario y proveedores: ver               | ✔ | ✔ | ✔ | ✔ |   |
| Inventario: productos, movimientos, proveedores, solicitudes | ✔ |   |   | ✔ |   |
| Agenda: ver                                 | ✔ | ✔ | ✔ | ✔ |   |
| Agenda: gestionar citas                     | ✔ | ✔ |   | ✔ |   |
| Registro de comunicaciones                  | ✔ | ✔ |   | ✔ |   |
| Panel de control                            | completo (con datos económicos) | operativo | operativo | operativo |   |
| Informes                                    | ✔ |   |   | ✔ |   |
| Usuarios, configuración, plantillas, auditoría, copias | ✔ |   |   |   |   |

Toda consulta del código de acceso queda registrada en la auditoría (usuario, fecha e IP).

La matriz exacta está en `apps/api/src/lib/permissions.ts` y la API la devuelve en
`GET /api/auth/me` para que el frontend adapte menús y botones.

Las transiciones de estado de los tickets también dependen del rol
(`apps/api/src/modules/tickets/status-machine.ts`).

## 5. Ciclo de vida del ticket (máquina de estados)

```
RECIBIDO ─► PENDIENTE_DIAGNOSTICO ─► EN_DIAGNOSTICO ─┬─► PENDIENTE_PRESUPUESTO ─► PRESUPUESTO_ENVIADO ─► PENDIENTE_APROBACION
   │                                                  │                                    │                     │
   │                                                  ├─► PENDIENTE_REPUESTOS ◄──┐         └──────────┬──────────┘
   │                                                  ├─► EN_REPARACION ◄────────┤                    ▼
   │                                                  └─► NO_REPARABLE           │          PRESUPUESTO_APROBADO ─► EN_REPARACION / PENDIENTE_REPUESTOS
   │                                                                             │
   │     EN_REPARACION ─► EN_PRUEBAS ─► REPARADO ─(control de calidad)─► PENDIENTE_RECOGIDA ─► ENTREGADO
   │          ▲               │             │
   │          └───────────────┴─────────────┘  (pruebas fallidas / QC rechazado)
   │
   └─► CANCELADO ─► PENDIENTE_RECOGIDA / ENTREGADO (devolución del equipo)
       NO_REPARABLE ─► PENDIENTE_RECOGIDA / ENTREGADO
```

* Cada cambio queda en `TicketStatusHistory` (estado anterior, nuevo, usuario, fecha y comentario)
  y en la línea de tiempo `TicketActivity`.
* Transiciones automáticas: enviar presupuesto → `PRESUPUESTO_ENVIADO` (también desde `RECIBIDO` o
  `PENDIENTE_DIAGNOSTICO`, para el presupuesto directo en mostrador); el cliente lo abre →
  `PENDIENTE_APROBACION`; aprobación → `PRESUPUESTO_APROBADO`.
* Al entregar un equipo reparado se crea automáticamente la **garantía** de la reparación.
* Ciertos cambios disparan notificaciones al cliente según plantillas configurables.

## 6. Modelo de datos

```mermaid
erDiagram
  Branch ||--o{ User : "trabaja en"
  Branch ||--o{ Ticket : "registra"
  Department ||--o{ User : ""
  Department ||--o{ Ticket : ""
  Client ||--o{ Device : "posee"
  Client ||--o{ Ticket : "abre"
  Client ||--o{ Quote : ""
  Client ||--o{ Invoice : ""
  Client ||--o{ User : "acceso portal"
  DeviceCategory ||--o{ Device : "clasifica"
  Device ||--o{ Ticket : "intervenciones"
  Device ||--o{ Warranty : ""
  User ||--o{ Ticket : "técnico asignado"
  Ticket ||--o{ TicketStatusHistory : "cambios de estado"
  Ticket ||--o{ TicketActivity : "línea de tiempo"
  Ticket ||--|| TechnicalReport : "ficha técnica"
  Ticket ||--o{ TicketTest : "pruebas"
  Ticket ||--o{ TimeEntry : "horas"
  Ticket ||--o{ TicketMaterial : "materiales"
  Ticket ||--o{ PartRequest : "solicitudes de repuestos"
  Ticket ||--o{ Attachment : "fotos/documentos/firmas"
  Ticket ||--o{ TicketMessage : "mensajes con cliente"
  Ticket ||--o{ Quote : ""
  Ticket ||--o{ Invoice : ""
  Ticket ||--o| Warranty : "genera"
  Warranty ||--o{ Ticket : "reclamaciones"
  Quote ||--o{ QuoteLine : ""
  Quote ||--o{ QuoteEvent : "trazabilidad"
  Invoice ||--o{ InvoiceLine : ""
  Invoice ||--o{ Payment : "cobros"
  Invoice ||--o| Invoice : "rectifica"
  Product ||--o{ StockMovement : ""
  Product ||--o{ ProductSerial : "números de serie"
  Product ||--o{ TicketMaterial : ""
  Supplier ||--o{ Product : "proveedor habitual"
  Supplier ||--o{ StockMovement : "entradas"
  Supplier ||--o{ PartRequest : ""
  User ||--o{ Session : ""
  User ||--o{ Notification : "avisos en app"
  User ||--o{ AuditLog : ""
  Client ||--o{ OutboundMessage : "comunicaciones"
  MessageTemplate ||--o{ OutboundMessage : ""
  Appointment }o--|| User : "técnico"
  Appointment }o--o| Client : ""
  Appointment }o--o| Ticket : ""
```

### Entidades principales

| Entidad | Descripción | Claves y relaciones |
|---|---|---|
| `CompanySettings` | Datos de empresa, logotipo, IVA por defecto, series, textos legales, etiquetas, retención de datos | Registro único (id = 1) |
| `Branch` / `Department` | Sucursales y departamentos técnicos (multisede) | Usuarios, clientes, tickets y citas referencian la sucursal |
| `User` | Personal y usuarios del portal (rol `CLIENTE` con `clientId`) | Contraseña Argon2id, bloqueo por intentos, sesiones |
| `Session` / `UserToken` | Sesiones de servidor (token aleatorio, solo se guarda su hash SHA-256) y tokens de activación/restablecimiento | Expiración por inactividad y absoluta, revocables |
| `Client` | Cliente particular o empresa, nº automático `CLI-000001` | Equipos, tickets, presupuestos, facturas, citas, garantías |
| `DeviceCategory` | Tipos de dispositivo configurables | — |
| `Device` | Ficha del equipo (nº serie, marca, modelo, inventario, estado físico, accesorios, fotos) | Pertenece a un cliente; historial = tickets |
| `Ticket` | Orden de reparación `SAT-AAAA-NNNNN` | Cliente, equipo, técnico, sucursal, estado, prioridad, código de acceso cifrado, código de seguimiento |
| `TicketStatusHistory` | Registro inmutable de cambios de estado | Usuario + fecha + comentario |
| `TicketActivity` | Línea de tiempo de actuaciones (públicas o internas) | — |
| `TechnicalReport` | Ficha técnica: problema, causa, diagnóstico, solución, componentes, pruebas, resultado, recomendaciones | 1:1 con ticket |
| `TicketTest` | Pruebas de funcionamiento con resultado OK/KO | — |
| `TimeEntry` | Partes de horas (cronómetro o manual), facturables o no | Técnico |
| `TicketMaterial` | Materiales y repuestos consumidos | Genera movimiento de stock |
| `PartRequest` | Solicitudes de repuestos (solicitado → pedido → recibido) | Proveedor, producto |
| `Attachment` | Fotos de entrada/salida/técnicas, documentos, firmas, logotipo | Almacenamiento privado, acceso controlado |
| `Quote` / `QuoteLine` / `QuoteEvent` | Presupuestos `PRE-AAAA-NNNNN`, líneas, trazabilidad de envío/visualización/decisión (fecha, IP, canal, firmante) | Cliente, ticket |
| `Invoice` / `InvoiceLine` / `Payment` | Facturas con serie y numeración correlativa sin huecos, inalterables una vez emitidas, cadena de huellas (VeriFactu), cobros | Cliente (con copia fiscal), ticket, presupuesto, factura rectificada |
| `Product` / `ProductSerial` / `StockMovement` | Inventario, números de serie, movimientos con stock resultante | Proveedor |
| `Supplier` | Proveedores | — |
| `Warranty` | Garantía de reparación (inicio, fin, condiciones) | Ticket origen, equipo, cliente; reclamaciones = tickets de garantía |
| `Appointment` | Agenda de técnicos y citas | Técnico, cliente, ticket, sucursal |
| `Notification` | Avisos internos en la aplicación | Usuario |
| `MessageTemplate` / `OutboundMessage` | Plantillas por evento y canal; registro de cada comunicación enviada (estado, error, reintentos) | Cliente, ticket |
| `TicketMessage` | Conversación cliente ↔ SAT desde el portal | Ticket |
| `TaxRate` | Tipos de IVA configurables | — |
| `Counter` | Contadores atómicos para numeraciones | — |
| `AuditLog` | Auditoría (quién, qué, cuándo, desde dónde, cambios) | Usuario |
| `Backup` | Copias de seguridad generadas | — |

## 7. Decisiones técnicas clave

* **Importes**: columnas `Decimal(12,2)` en PostgreSQL; los cálculos se hacen en céntimos enteros
  con redondeo por línea, desglose de IVA por tipo y descuentos por línea y global.
* **Numeración correlativa**: tabla `Counter` incrementada con `INSERT ... ON CONFLICT DO UPDATE`
  dentro de la misma transacción que crea el documento → sin duplicados ni huecos.
* **Facturas inalterables**: un borrador puede editarse; al emitir se asigna número, se congela
  una copia de los datos fiscales del cliente y se calcula la huella encadenada (SHA-256, formato
  VeriFactu). Las correcciones se hacen con facturas rectificativas.
* **Datos sensibles**: los códigos de acceso a dispositivos se cifran con AES-256-GCM (clave en
  `DATA_ENCRYPTION_KEY`), solo se muestran a roles autorizados, cada visualización se audita y se
  eliminan automáticamente tras la entrega (plazo configurable).
* **Archivos privados**: nunca se sirven como estáticos; `GET /api/files/:id` comprueba permisos.
  Las fotos se reorientan y se eliminan sus metadatos EXIF (geolocalización).
* **Sesiones**: cookie `HttpOnly`, `SameSite=Lax`, y `Secure` (junto con HSTS) cuando `APP_URL` usa HTTPS;
  token CSRF por sesión en cabecera `X-CSRF-Token` para cualquier petición que modifique datos.
* **Escalabilidad**: API sin estado (sesiones en BD) → varias instancias tras un balanceador;
  almacenamiento S3 compatible; índices en búsquedas frecuentes; paginación en todos los listados;
  modelo preparado para sucursales, departamentos y clientes empresariales con varios usuarios.

## 8. Fases de desarrollo

| Fase | Contenido | Ubicación principal |
|---|---|---|
| 1 | Arquitectura, BD, autenticación | `prisma/`, `modules/auth`, `middleware/` |
| 2 | Clientes y dispositivos | `modules/clients`, `modules/devices` |
| 3 | Tickets y órdenes de reparación | `modules/tickets` |
| 4 | Gestión técnica y asignación | `modules/technical` |
| 5 | Presupuestos y aprobaciones | `modules/quotes` |
| 6 | Inventario y proveedores | `modules/inventory` |
| 7 | Notificaciones y portal del cliente | `modules/notifications`, `modules/portal`, `modules/public` |
| 8 | Facturación y PDF | `modules/invoices`, `lib/pdf` |
| 9 | Dashboard, estadísticas e informes | `modules/dashboard`, `modules/reports` |
| 10 | Seguridad, pruebas y optimización | `middleware/`, `apps/api/tests/` (Vitest + Supertest) |
