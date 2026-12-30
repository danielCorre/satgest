# SATGest — Arquitectura del sistema

Sistema integral de ticketing y gestión de reparaciones para un Servicio de Asistencia Técnica (SAT)
de sistemas informáticos y electrónicos.

## 1. Visión general

```
┌──────────────────────────────────────────────┐
│  Navegador (web publicada en GitHub Pages)   │
│                                              │
│  Interfaz React 19 + Vite + Tailwind         │
│   ─ Personal: panel, taller, tickets…        │
│   ─ Portal del cliente                       │
│   ─ Seguimiento público y formulario web     │
│              │ api.get/post… (rutas REST)    │
│              ▼                               │
│  Backend en el navegador (src/backend)       │
│   ─ Enrutador con las mismas rutas REST      │        ┌──────────────────────────────┐
│   ─ Validación (Zod), permisos por rol       │  SDK   │  Firebase (plan Spark)       │
│   ─ Máquina de estados, presupuestos, PDF    │ ─────► │   Authentication             │
│   ─ Procesador de la bandeja de entrada      │        │   Cloud Firestore            │
│   ─ Tareas automáticas                       │        │   + reglas de seguridad      │
└──────────────────────────────────────────────┘        └──────────────────────────────┘
```

- **No hay servidor propio.** La lógica que antes tenía la API (validación, estados, presupuestos, PDF, avisos) se ejecuta en el navegador de quien usa la aplicación, contra Firestore.
- **La barrera de seguridad son las reglas de Firestore** ([`firestore.rules`](../firestore.rules)), que Google evalúa en cada lectura y escritura. El código del navegador puede modificarse; las reglas no. Por eso cada permiso importante está en las reglas: quién lee cada colección, quién escribe, qué campos puede cambiar cada rol y qué transiciones puede hacer un técnico.
- **Lo que llega de fuera** (formulario web, mensajes y respuestas de clientes) no puede escribir en los datos internos: se guarda en colecciones de entrada validadas por las reglas (`submissions`, `inbox`), y la aplicación de recepción, responsables o administración lo convierte en tickets, mensajes o decisiones en cuanto alguien de esos roles la tiene abierta.
- **Proyecciones públicas.** Los datos que pueden ver clientes o visitantes se copian, filtrados, en documentos aparte (`tracking`, `portalClients`, `portalDevices`, `portalQuotes`, `public/company`). Nunca se exponen las fichas internas.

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
    db.ts, http.ts, errors.ts, validators.ts, money.ts, labels.ts, defaults.ts…
  modules/
    auth.ts            Inicio de sesión, contraseña, privacidad del portal, instalación inicial
    users.ts           Personal: alta (Auth + perfil), roles, cierre de sesiones
    clients.ts         Clientes, accesos al portal, exportación y anonimización RGPD
    devices.ts         Equipos, fotos, etiqueta
    tickets-core.ts    Ticket, numeración, máquina de estados, resúmenes e índices
    tickets.ts         Rutas de tickets: alta, asignación, estados, entrega, código de acceso…
    technical.ts       Trabajo técnico: ficha, pruebas, tiempos, materiales, control de calidad
    quotes-core.ts     Presupuesto, totales, proyecciones para cliente
    quotes.ts          Rutas de presupuestos: borrador, envío, decisión, PDF
    intake.ts          Enlaces de entrada web y conversión de solicitudes en tickets
    portal.ts          Seguimiento público y portal del cliente
    notifications.ts   Avisos internos y comunicaciones a clientes (plantillas, envío manual)
    processor.ts       Bandeja de entrada y tareas automáticas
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
  App.tsx              Rutas (personal, portal, públicas) y guardas por rol
  lib/                 api (llamadas al backend local), auth (sesión y refresco en vivo), consultas…
  layouts/             Personal, portal del cliente, páginas públicas
  pages/               Pantallas por módulo
  components/          Componentes comunes: tablas, formularios, firma, adjuntos…
  firebase-config.ts   Configuración web del proyecto de Firebase
```

Cuando otra persona cambia datos, los índices en vivo avisan a la interfaz y las listas visibles se refrescan solas.

## 4. Roles y permisos

| Permiso / Rol                               | Admin | Recepción | Técnico | Resp. técnico | Cliente |
|---------------------------------------------|:-----:|:---------:|:-------:|:-------------:|:-------:|
| Clientes: ver                               | ✔ | ✔ | ✔ | ✔ | sus datos |
| Clientes: crear y editar                    | ✔ | ✔ |   |   | preferencias propias |
| Clientes: dar acceso al portal              | ✔ | ✔ |   |   |   |
| Clientes: eliminar / anonimizar (RGPD)      | ✔ |   |   |   |   |
| Equipos: ver / editar                       | ✔ | ✔ | ✔ | ✔ | propios (ver) |
| Equipos: crear                              | ✔ | ✔ |   | ✔ |   |
| Reparaciones: ver ficha completa            | todas | todas | asignadas y sin asignar | todas | propias (vista pública) |
| Reparaciones: crear, editar, cancelar       | ✔ | ✔ |   | ✔ |   |
| Asignar técnicos                            | ✔ |   |   | ✔ |   |
| Entrada web: crear y gestionar enlaces      | ✔ | ✔ | ✔ | ✔ |   |
| Trabajo técnico (ficha, tiempos, materiales, pruebas) | ✔ |   | asignadas | ✔ |   |
| Control de calidad                          | ✔ |   |   | ✔ |   |
| Código de acceso del equipo: consultar      | ✔ | ✔ | solo si es el asignado | ✔ |   |
| Entrega con firma                           | ✔ | ✔ |   | ✔ |   |
| Presupuestos: crear borrador                | ✔ | ✔ | ✔ | ✔ |   |
| Presupuestos: enviar y registrar decisión   | ✔ | ✔ |   | ✔ | aprobar / rechazar los suyos |
| Comunicaciones a clientes                   | ✔ | ✔ |   | ✔ |   |
| Panel de control                            | ✔ | ✔ | sus reparaciones | ✔ |   |
| Informes                                    | ✔ |   |   | ✔ |   |
| Usuarios, configuración, plantillas, auditoría, copias | ✔ |   |   |   |   |

Dónde se aplica cada permiso:

- `apps/web/src/backend/core/permissions.ts`: la matriz que usan las rutas y la interfaz.
- [`firestore.rules`](../firestore.rules): la comprobación real. Entre otras cosas:
  - el perfil (`users/{uid}`) debe estar activo, y la sesión haberse iniciado después del último cierre de sesiones (`revokedAt`);
  - un técnico solo lee y modifica los tickets asignados a él o sin asignar, no puede reasignarlos a otra persona, y no puede pasar un ticket a estados reservados a recepción o responsables (presupuesto enviado o aprobado, cancelado, entregado, ni pendiente de recogida saltándose el control de calidad);
  - un técnico solo crea y edita presupuestos en borrador;
  - los códigos de acceso (`secrets`) solo los leen recepción, responsables, administración y el técnico asignado; nadie puede listarlos;
  - la numeración (`counters`) solo avanza de uno en uno;
  - la auditoría solo admite añadir registros, con la hora del servidor y el usuario real;
  - un cliente solo lee sus proyecciones y solo cambia sus preferencias de contacto.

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
* Transiciones automáticas: enviar presupuesto → `PRESUPUESTO_ENVIADO` (también desde `RECIBIDO` o `PENDIENTE_DIAGNOSTICO`, para el presupuesto directo en mostrador); el cliente lo abre → `PENDIENTE_APROBACION`; aprobación → `PRESUPUESTO_APROBADO`.
* Al entregar un equipo reparado se crea automáticamente la **garantía** de la reparación.
* Ciertos cambios preparan avisos al cliente según las plantillas configuradas.

## 6. Modelo de datos (Firestore)

| Colección | Contenido | Quién la lee |
|---|---|---|
| `config/company`, `config/catalog` | Datos de la entidad y ajustes; sedes, departamentos, IVA, tipos de equipo | Personal |
| `public/company` | Proyección pública: nombre, contacto, logotipo, textos legales, tipos de equipo | Cualquiera |
| `templates/{evento_canal}` | Plantillas de mensajes | Personal |
| `users/{uid}` (+ `notifications`) | Perfil: rol, activo, sede, color, cronómetro, `revokedAt` | La propia persona y el personal |
| `clients/{id}`, `clientIndex/{0..7}` | Fichas de cliente y su índice resumido | Personal |
| `portalClients/{id}` | Lo que ve el cliente de su ficha | El propio cliente y el personal |
| `devices/{id}`, `deviceIndex/{0..7}`, `portalDevices/{id}` | Equipos, índice y proyección para el portal | Personal; el cliente, los suyos |
| `tickets/{id}` (+ `activities`), `ticketIndex/{AAAA-MM}` | Tickets completos y su índice mensual resumido | Personal (técnico: asignados o sin asignar) |
| `secrets/{ticketId}` | Código de acceso al equipo | Recepción, responsables, administración y el técnico asignado |
| `tracking/{número_código}` (+ `messages`) | Vista pública del ticket y conversación; el identificador es secreto | Quien conoce número y código; el cliente, los suyos |
| `quotes/{id}`, `quoteIndex/{AAAA-MM}`, `portalQuotes/{id}` | Presupuestos, índice y proyección para el portal | Personal; el cliente, los suyos |
| `files/{id}` (+ `chunks`) | Fotos, firmas y documentos en trozos de menos de 1 MB | Personal; el cliente, los marcados como visibles |
| `outbox/{id}` | Comunicaciones a clientes y su estado (pendiente, enviada, descartada) | Personal |
| `intakeLinks/{id}`, `intakeForms/{token}` | Enlaces de entrada web y su proyección pública | Personal; el formulario, con el enlace |
| `submissions/{código}` | Solicitudes del formulario web hasta que se registran (después solo queda la referencia) | Quien conoce el código; recepción y responsables |
| `inbox/{id}` | Mensajes, respuestas a presupuestos, privacidad y preferencias enviados por clientes | Recepción, responsables y administración |
| `audit/{id}` | Auditoría (solo añadir) | Administración |
| `counters/{clave}` | Numeración correlativa (tickets, clientes, presupuestos) | Personal |
| `meta/setup`, `meta/maintenance`, `backups/{id}` | Instalación, tareas automáticas, registro de copias | Según el caso |

Los listados (tickets, clientes, equipos, presupuestos) se leen de índices resumidos y se mantienen en memoria con actualizaciones en vivo: abrir una lista no vuelve a leer cada documento, lo que mantiene el consumo dentro de la cuota gratuita.

## 7. Decisiones técnicas clave

| Decisión | Motivo |
|---|---|
| Firebase en plan Spark, sin servidor | Coste cero y sin mantenimiento de servidores; GitHub Pages sirve la web |
| Lógica en el navegador con rutas REST | Las pantallas se reutilizan sin cambios y la lógica queda en módulos probados |
| Reglas de Firestore como barrera de seguridad | Son lo único que no puede alterar quien manipula el navegador |
| Bandeja de entrada para lo que envían los clientes | Sin funciones en la nube (plan Spark), lo valida la regla y lo procesa una sesión del personal |
| Proyecciones públicas separadas | Clientes y visitantes nunca leen fichas internas, ni con consultas manipuladas |
| Índices resumidos con actualización en vivo | Listados rápidos y pocas lecturas |
| Escrituras al final de cada transacción | Firestore exige todas las lecturas antes de escribir; los módulos pueden escribir en orden natural |
| PDF y Excel en el navegador | Sin servidor; PDFKit y ExcelJS se cargan solo cuando se necesitan |
| Avisos al cliente con envío manual | El plan gratuito no permite enviar correos desde servidor; el texto se prepara con la plantilla y se envía con un clic |
