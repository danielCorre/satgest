# SATGest — Arquitectura del sistema

Sistema integral de ticketing y gestión de reparaciones para un Servicio de Asistencia Técnica (SAT)
de sistemas informáticos y electrónicos. Es de uso **interno**: solo entra el personal y solo se
registran reparaciones de personas y centros de la propia entidad.

## 1. Visión general

```
┌──────────────────────────────────────────────┐
│  Navegador (web publicada en GitHub Pages)   │
│                                              │
│  Interfaz React 19 + Vite + Tailwind         │
│   ─ Personal: panel, taller, tickets…        │
│   ─ Acceso e instalación inicial             │
│              │ api.get/post… (rutas REST)    │
│              ▼                               │
│  Backend en el navegador (src/backend)       │
│   ─ Enrutador con las mismas rutas REST      │        ┌──────────────────────────────┐
│   ─ Validación (Zod), permisos por rol       │  SDK   │  Firebase (plan Spark)       │
│   ─ Máquina de estados, presupuestos, PDF    │ ─────► │   Authentication             │
│   ─ Tareas automáticas                       │        │   Cloud Firestore            │
│                                              │        │   + reglas de seguridad      │
└──────────────────────────────────────────────┘        └──────────────────────────────┘
```

- **No hay servidor propio.** La lógica que antes tenía la API (validación, estados, presupuestos, PDF, avisos) se ejecuta en el navegador de quien usa la aplicación, contra Firestore.
- **La barrera de seguridad son las reglas de Firestore** ([`firestore.rules`](../firestore.rules)), que Google evalúa en cada lectura y escritura. El código del navegador puede modificarse; las reglas no. Por eso cada permiso importante está en las reglas: quién lee cada colección, quién escribe, qué campos puede cambiar cada rol y qué transiciones puede hacer un técnico.
- **Nada entra desde fuera sin cuenta.** No hay consulta pública ni formularios de entrada: las reparaciones las da de alta el personal con sesión iniciada. Sin sesión solo se puede leer `public/company` (nombre, contacto, logotipo y textos legales de la entidad); el resto de rutas de Firestore está cerrado.
- **Portal de clientes con proyecciones.** Un usuario con rol `CLIENTE` (vinculado a una ficha con `clientId`) no lee las colecciones del personal: lee copias sin datos internos que el personal escribe en la misma operación que el original (`portalClients`, `portalDevices`, `portalQuotes` y `tracking/{número}_{código}` con su hilo de mensajes). Las reglas solo le dejan leer las que llevan su `clientId`. Lo que envía el cliente (mensajes, respuestas a presupuestos, primera consulta de un presupuesto) queda en `inbox`, validado por las reglas, y lo registra la siguiente sesión abierta de administración, recepción o responsable técnico (`processor.ts`), con transacciones para no duplicarlo.

## 2. Backend en el navegador: estructura

```
apps/web/src/backend/
  index.ts             Arranque: Firebase, sesión, perfil en vivo, procesador y rutas
  core/
    router.ts          Rutas REST (GET /tickets/:id…) con permisos por ruta; FileResult para documentos
    context.ts         Contexto de la petición: Firestore, Auth, usuario y su perfil
    permissions.ts     Matriz de permisos por rol (la interfaz la usa para menús y botones)
    tx.ts              Transacciones (escrituras al final) y lotes
    live.ts            Índices en memoria sincronizados en vivo (listados sin lecturas extra)
    db.ts, http.ts, errors.ts, money.ts, labels.ts, defaults.ts…
  modules/
    auth.ts            Inicio de sesión, contraseña, instalación inicial
    users.ts           Personal: alta (Auth + perfil), roles, cierre de sesiones
    clients.ts         Clientes (nombre, correo, centro y observaciones), accesos al portal, exportación y anonimización RGPD
    devices.ts         Equipos, fotos, etiqueta
    tickets-core.ts    Ticket, numeración, máquina de estados, resúmenes e índices
    tickets.ts         Rutas de tickets: alta, asignación, estados, entrega, código de acceso…
    technical.ts       Trabajo técnico: ficha, pruebas, tiempos, materiales, control de calidad
    quotes-core.ts     Presupuesto y totales (sin impuestos)
    quotes.ts          Rutas de presupuestos: borrador, envío, decisión, PDF
    notifications.ts   Avisos internos y comunicaciones a clientes (plantillas, envío manual)
    portal.ts          Rutas del portal de clientes (solo con rol Cliente): reparaciones, presupuestos, equipos, mensajes
    processor.ts       Bandeja del portal y tareas automáticas
    analytics.ts, export.ts   Panel, informes, búsqueda global, Excel/CSV, auditoría
    settings.ts        Configuración, catálogos, plantillas, logotipo
    files.ts           Archivos en Firestore (troceados), reducción de fotos
    admin.ts           Archivos, copias de seguridad, mantenimiento
    pdf/               Resguardo, etiquetas, presupuesto, justificante de entrega, informes
```

La interfaz llama a `api.get('/tickets')`, `api.post('/tickets/123/status', …)` como si hubiera una API; `lib/api.ts` lo envía al enrutador local. Así las pantallas no dependen de Firestore directamente.

## 3. Frontend: estructura

```
apps/web/src/
  App.tsx              Rutas (personal, portal, acceso e instalación) y guardas por rol
  lib/                 api (llamadas al backend local), auth (sesión y refresco en vivo), consultas…
  layouts/             Personal y pantallas sin sesión
  pages/               Pantallas por módulo
  components/          Componentes comunes: tablas, formularios, firma, adjuntos…
  firebase-config.ts   Configuración web del proyecto de Firebase
```

Cuando otra persona cambia datos, los índices en vivo avisan a la interfaz y las listas visibles se refrescan solas.

## 4. Roles y permisos

El administrador también trabaja como técnico: aparece en la lista de técnicos y se le pueden asignar reparaciones. Las cuentas de cliente no se crean en **Usuarios**, sino desde la ficha de cada cliente (pestaña **Acceso al portal**), y solo entran en el portal.

| Permiso / Rol                               | Admin | Recepción | Técnico | Resp. técnico |
|---------------------------------------------|:-----:|:---------:|:-------:|:-------------:|
| Clientes: ver                               | ✔ | ✔ | ✔ | ✔ |
| Clientes: crear y editar                    | ✔ | ✔ |   |   |
| Clientes: eliminar / anonimizar (RGPD)      | ✔ |   |   |   |
| Equipos: ver / editar                       | ✔ | ✔ | ✔ | ✔ |
| Equipos: crear                              | ✔ | ✔ |   | ✔ |
| Reparaciones: ver ficha completa            | todas | todas | asignadas y sin asignar | todas |
| Reparaciones: crear, editar, cancelar       | ✔ | ✔ |   | ✔ |
| Asignar técnicos                            | ✔ |   |   | ✔ |
| Trabajo técnico (ficha, tiempos, materiales, pruebas) | ✔ |   | asignadas | ✔ |
| Control de calidad                          | ✔ |   |   | ✔ |
| Código de acceso del equipo: consultar      | ✔ | ✔ | solo si es el asignado | ✔ |
| Entrega con firma                           | ✔ | ✔ |   | ✔ |
| Presupuestos: crear borrador                | ✔ | ✔ | ✔ | ✔ |
| Presupuestos: enviar y registrar la respuesta | ✔ | ✔ |   | ✔ |
| Comunicaciones a clientes                   | ✔ | ✔ |   | ✔ |
| Dar y quitar acceso al portal               | ✔ | ✔ |   |   |
| Mensajes con el cliente                     | ✔ | ✔ | asignadas | ✔ |
| Panel de control                            | ✔ | ✔ | sus reparaciones | ✔ |
| Informes                                    | ✔ |   |   | ✔ |
| Usuarios, configuración, plantillas, auditoría, copias | ✔ |   |   |   |

Dónde se aplica cada permiso:

- `apps/web/src/backend/core/permissions.ts`: la matriz que usan las rutas y la interfaz.
- [`firestore.rules`](../firestore.rules): la comprobación real. Entre otras cosas:
  - el perfil (`users/{uid}`) debe estar activo, y la sesión haberse iniciado después del último cierre de sesiones (`revokedAt`);
  - un técnico solo lee y modifica los tickets asignados a él o sin asignar, no puede reasignarlos a otra persona, y no puede pasar un ticket a estados reservados a recepción o responsables (presupuesto enviado o aprobado, cancelado, entregado, ni pendiente de recogida saltándose el control de calidad);
  - un técnico solo crea y edita presupuestos en borrador;
  - los códigos de acceso (`secrets`) solo los leen recepción, responsables, administración y el técnico asignado; nadie puede listarlos;
  - la numeración (`counters`) solo avanza de uno en uno;
  - la auditoría solo admite añadir registros, con la hora del servidor y el usuario real;
  - un cliente solo lee las proyecciones con su `clientId` y los archivos marcados como visibles de sus reparaciones; solo escribe mensajes en el hilo de sus reparaciones y respuestas en la bandeja (una por presupuesto, si está pendiente y en plazo); no puede cambiar su rol ni su cliente;
  - sin sesión solo se lee `public/company`; cualquier otra ruta está cerrada.

Las transiciones de estado dependen también del rol (`tickets-core.ts`, `TRANSITIONS`).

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

* Cada cambio queda en el historial de estados del ticket (estado anterior, nuevo, usuario, fecha y comentario) y en la línea de tiempo (`tickets/{id}/activities`).
* Transiciones automáticas: enviar presupuesto → `PRESUPUESTO_ENVIADO` (también desde `RECIBIDO` o `PENDIENTE_DIAGNOSTICO`, para el presupuesto directo en mostrador); cuando el cliente lo abre por primera vez en el portal (o el personal lo marca) → `PENDIENTE_APROBACION`; al registrar la aceptación (del portal o del personal) → `PRESUPUESTO_APROBADO`.
* Al entregar un equipo reparado se crea automáticamente la **garantía** de la reparación.
* Ciertos cambios preparan avisos al cliente según las plantillas configuradas.

## 6. Modelo de datos (Firestore)

| Colección | Contenido | Quién la lee |
|---|---|---|
| `config/company`, `config/catalog` | Datos de la entidad y ajustes; sedes, departamentos, tipos de equipo | Personal |
| `public/company` | Nombre, contacto, logotipo y textos legales de la entidad (pantalla de acceso y portal) | Cualquiera |
| `templates/{evento_canal}` | Plantillas de mensajes | Personal |
| `users/{uid}` (+ `notifications`) | Perfil: rol, activo, sede, color, cronómetro, `revokedAt`; en los clientes, `clientId` y aceptación de la privacidad | La propia persona y el personal |
| `clients/{id}`, `clientIndex/{0..7}` | Fichas de cliente (nombre, correo, centro, observaciones) y su índice resumido | Personal |
| `devices/{id}`, `deviceIndex/{0..7}` | Equipos y su índice | Personal |
| `tickets/{id}` (+ `activities`), `ticketIndex/{AAAA-MM}` | Tickets completos y su índice mensual resumido | Personal (técnico: asignados o sin asignar) |
| `secrets/{ticketId}` | Código de acceso al equipo | Recepción, responsables, administración y el técnico asignado |
| `quotes/{id}`, `quoteIndex/{AAAA-MM}` | Presupuestos (importes sin impuestos) y su índice | Personal |
| `files/{id}` (+ `chunks`) | Fotos, firmas y documentos en trozos de menos de 1 MB | Personal; el cliente, los suyos marcados como visibles |
| `portalClients/{id}`, `portalDevices/{id}`, `portalQuotes/{id}` | Lo que ve el cliente de su ficha, sus equipos y sus presupuestos enviados | Personal y el cliente al que pertenecen |
| `tracking/{número}_{código}` (+ `messages`) | Vista de cada reparación para el portal (estado, historial, notas y fotos visibles, informe, presupuestos) y mensajes con el cliente | Personal y el cliente al que pertenece (no es pública) |
| `inbox/{id}` | Mensajes, respuestas a presupuestos y primeras consultas enviadas desde el portal, hasta que las registra el personal | Recepción, responsables y administración |
| `outbox/{id}` | Comunicaciones a clientes y su estado (pendiente, enviada, descartada) | Personal |
| `audit/{id}` | Auditoría (solo añadir) | Administración |
| `counters/{clave}` | Numeración correlativa (tickets, clientes, presupuestos) | Personal |
| `meta/setup`, `meta/maintenance`, `meta/portal`, `backups/{id}` | Instalación, tareas automáticas, preparación inicial del portal, registro de copias | Según el caso |

Los listados (tickets, clientes, equipos, presupuestos) se leen de índices resumidos y se mantienen en memoria con actualizaciones en vivo: abrir una lista no vuelve a leer cada documento, lo que mantiene el consumo dentro de la cuota gratuita.

## 7. Decisiones técnicas clave

| Decisión | Motivo |
|---|---|
| Firebase en plan Spark, sin servidor | Coste cero y sin mantenimiento de servidores; GitHub Pages sirve la web |
| Lógica en el navegador con rutas REST | Las pantallas se reutilizan sin cambios y la lógica queda en módulos probados |
| Reglas de Firestore como barrera de seguridad | Son lo único que no puede alterar quien manipula el navegador |
| Sin entradas públicas | Solo se atienden reparaciones de la propia entidad; sin consulta pública ni formularios no hay nada que exponer sin cuenta |
| Portal con proyecciones y bandeja | El cliente nunca lee los documentos del personal (notas internas, costes, códigos); lo que envía lo valida la regla y lo registra una sesión del personal, sin funciones de servidor |
| Ficha de cliente mínima | Solo los datos necesarios para avisar y localizar a la persona (nombre, correo, centro); sin DNI, teléfonos ni dirección |
| Presupuestos sin impuestos | Son internos: sirven para autorizar el gasto, no son facturas |
| Índices resumidos con actualización en vivo | Listados rápidos y pocas lecturas |
| Escrituras al final de cada transacción | Firestore exige todas las lecturas antes de escribir; los módulos pueden escribir en orden natural |
| PDF y Excel en el navegador | Sin servidor; PDFKit y ExcelJS se cargan solo cuando se necesitan |
| Avisos al cliente con envío manual | El plan gratuito no permite enviar correos desde servidor; el texto se prepara con la plantilla y se envía con un clic |
