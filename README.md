# SATGest · Fundación Juan XXIII

Sistema de ticketing y gestión de reparaciones del servicio de asistencia técnica (SAT) de equipos informáticos y electrónicos, preparado para la Fundación Juan XXIII.

Funciona **sin servidor propio**: la web se publica gratis en **GitHub Pages** y los datos se guardan en **Firebase** (Authentication para las cuentas y Firestore como base de datos), en el plan gratuito Spark.

Cubre todo el ciclo de una reparación:

- entrada de la solicitud: en el mostrador o desde un **formulario web público**;
- recepción del equipo con resguardo firmado;
- diagnóstico y trabajo técnico;
- presupuesto y aceptación del cliente;
- reparación, pruebas y control de calidad;
- entrega con firma y garantía.

Es solo ticketing: no incluye facturación, cobros, inventario ni agenda.

| Área | Qué incluye |
|---|---|
| Entrada web | Enlaces a un formulario público que cualquier operario puede crear; cada envío se convierte en ticket con aviso interno; código QR para el mostrador; caducidad o desactivación |
| Recepción | Clientes, equipos (12 tipos), alta de tickets `SAT-2026-00001`, resguardo y etiqueta con QR, firma en pantalla, fotos, código de acceso con acceso restringido |
| Taller | Panel del técnico, 15 estados con historial, diagnóstico, ficha técnica, pruebas, tiempos, materiales utilizados, control de calidad |
| Presupuestos | Mano de obra, piezas, materiales, desplazamiento, servicios y descuentos; IVA configurable; PDF; aceptación o rechazo trazado (portal, enlace público o personal) |
| Clientes | Portal con sus reparaciones, presupuestos y mensajes; seguimiento público con nº de ticket + código |
| Comunicaciones | Avisos al cliente redactados con plantillas, listos para enviar con un clic por correo o WhatsApp |
| Gestión | Panel con indicadores y gráficas, informes PDF, exportación a Excel/CSV, búsqueda global, garantías |
| Administración | Usuarios y roles, plantillas de mensajes, datos de la fundación y logotipo, auditoría, copias de seguridad, RGPD |

Roles: **Administrador**, **Recepción**, **Técnico**, **Responsable técnico** y **Cliente**. La interfaz solo muestra a cada rol lo que puede usar, y las **reglas de seguridad de Firestore** (`firestore.rules`) lo vuelven a comprobar en cada lectura y escritura (matriz en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md#4-roles-y-permisos)).

## Puesta en marcha

Guía paso a paso en [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md). En resumen:

1. En la [consola de Firebase](https://console.firebase.google.com/), cree un proyecto con plan **Spark** (gratuito, sin tarjeta) y:
   - active **Authentication → Correo electrónico/contraseña**;
   - cree la base de datos **Firestore** (ubicación en Europa, por ejemplo `eur3`);
   - añada `<usuario>.github.io` en **Authentication → Configuración → Dominios autorizados**;
   - registre una **app web** y copie su configuración en [`apps/web/src/firebase-config.ts`](apps/web/src/firebase-config.ts).
2. Publique las reglas de seguridad de Firestore: pegue [`firestore.rules`](firestore.rules) en **Firestore → Reglas** de la consola, o use la línea de comandos:

   ```bash
   npx firebase deploy --only firestore --project ID-DE-SU-PROYECTO
   ```

3. En GitHub, **Settings → Pages → Source: GitHub Actions**. Cada cambio en `main` publica la web.
4. Abra la web: la primera vez muestra la **instalación inicial**, donde se crea la cuenta de administración.

## Cómo funciona sin servidor

| Necesidad | Solución |
|---|---|
| Datos y permisos | Firestore + reglas de seguridad: cada persona solo puede leer y escribir lo que su rol permite, aunque intente saltarse la interfaz |
| Cuentas y contraseñas | Firebase Authentication; Firebase envía los correos para elegir o restablecer la contraseña |
| Lo que envían los clientes sin sesión o desde el portal (formulario web, mensajes, respuestas a presupuestos) | Se guarda en una bandeja de entrada validada por las reglas, y la registra la aplicación de cualquier persona de recepción, responsables o administración que la tenga abierta |
| Tareas automáticas (caducar presupuestos, avisos de retraso, borrar códigos de acceso caducados) | Se ejecutan cada 3 horas como máximo mientras alguien de esos roles tiene la aplicación abierta (o con **Configuración → Integraciones → Ejecutar ahora**) |
| Avisos a clientes por correo y WhatsApp | Se preparan con su plantilla en **Comunicaciones** y se envían con un clic desde el correo o WhatsApp del servicio técnico |
| PDF, Excel y copias de seguridad | Se generan en el navegador |
| Fotos y documentos | Se guardan en Firestore troceados; las fotos se reducen en el navegador (sin datos de ubicación) y cada archivo puede ocupar hasta 5 MB |

## Tecnología

| Capa | Tecnología |
|---|---|
| Interfaz | React 19, Vite, Tailwind CSS 4, TanStack Query, Recharts |
| Datos y cuentas | Firebase Authentication, Cloud Firestore con reglas de seguridad |
| Lógica | TypeScript en el navegador (`apps/web/src/backend`), validación con Zod |
| Documentos | PDFKit (resguardos, presupuestos, informes, justificantes de entrega), códigos QR, ExcelJS |
| Publicación | GitHub Pages con GitHub Actions |

Estructura del repositorio:

```
apps/web/src/backend    Lógica de la aplicación sobre Firestore (módulos, permisos, PDF, tareas)
apps/web/src            Interfaz del personal, portal del cliente y páginas públicas
apps/web/test           Pruebas contra los emuladores de Firebase
firestore.rules         Reglas de seguridad de Firestore (control de acceso real)
firebase.json           Configuración de Firebase CLI y de los emuladores
docs/                   Arquitectura, despliegue, integraciones, operación, seguridad y RGPD
.github/workflows/      Publicación en GitHub Pages y pruebas automáticas
```

La versión anterior, con API Node.js y PostgreSQL en un servidor, se conserva en la rama `version-servidor`.

## Desarrollo local

Requisitos: Node.js 22 o superior y Java 25 o superior (para los emuladores de Firebase).

1. Instale las dependencias:

   ```bash
   npm install
   ```

2. Arranque los emuladores de Firebase y la web conectada a ellos:

   ```bash
   npm run dev:local
   ```

3. Abra `http://localhost:5173` y complete la instalación inicial. Los datos solo existen mientras los emuladores están en marcha.

### Scripts

| Comando | Qué hace |
|---|---|
| `npm run dev:local` | Emuladores de Firebase (Authentication y Firestore) y la web conectada a ellos |
| `npm run dev` | La web conectada al proyecto de Firebase de `firebase-config.ts` |
| `npm run build` | Compila la web en `apps/web/dist` |
| `npm test` | Arranca los emuladores y ejecuta las pruebas |
| `npm run typecheck` | Comprobación de tipos |
| `npm run deploy:rules` | Publica las reglas e índices de Firestore (requiere `firebase login`) |

## Pruebas

`npm test` arranca los emuladores de Firebase con las reglas reales y ejecuta las pruebas de `apps/web/test`. También se ejecutan en GitHub Actions en cada cambio. Cubren:

- instalación inicial (solo una vez), inicio de sesión y expulsión al cerrar las sesiones de un usuario;
- que el personal no administrador no pueda gestionar usuarios ni configuración, ni escribiendo directamente en Firestore;
- numeración correlativa de tickets, que nadie pueda saltarse números, y el flujo completo con control de calidad, entrega firmada y garantía;
- el código de acceso: solo lo lee el técnico asignado (o recepción y responsables), nunca otro técnico;
- que un técnico no pueda saltarse el control de calidad ni enviar presupuestos escribiendo directamente en la base de datos;
- los documentos PDF;
- la consulta pública sin datos internos, los mensajes del cliente y la aceptación de presupuestos (una sola respuesta);
- la caducidad automática de presupuestos;
- el formulario web: creación de cliente, equipo y ticket, borrado de los datos personales de la solicitud y enlaces desactivados;
- el portal: cada cliente solo ve lo suyo, responde presupuestos y cambia sus preferencias;
- la auditoría de solo añadir, las comunicaciones pendientes de envío y la copia de seguridad sin códigos de acceso.

## Documentación

- [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md): proyecto de Firebase, reglas, GitHub Pages y primera instalación.
- [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md): arquitectura, modelo de datos, estados, roles y permisos.
- [docs/INTEGRACIONES.md](docs/INTEGRACIONES.md): correos de Firebase, avisos por correo y WhatsApp, plantillas de mensajes.
- [docs/OPERACION.md](docs/OPERACION.md): uso diario, tareas automáticas, copias de seguridad, límites del plan gratuito.
- [docs/SEGURIDAD_RGPD.md](docs/SEGURIDAD_RGPD.md): medidas de seguridad y de protección de datos.
