# SATGest · Fundación Juan XXIII

Sistema de ticketing y gestión de reparaciones del servicio de asistencia técnica (SAT) de equipos informáticos y electrónicos, preparado para la Fundación Juan XXIII.

La instalación arranca con el nombre de la fundación (variables `SEED_COMPANY_*`). El CIF, la dirección, el teléfono, el correo y el logotipo se completan en **Administración → Configuración → Empresa**, y aparecen en la aplicación, los PDF y los correos.

Cubre todo el ciclo de una reparación:

- recepción del equipo con resguardo firmado;
- diagnóstico y trabajo técnico;
- presupuesto y aceptación del cliente;
- reparación, pruebas y control de calidad;
- entrega con firma;
- facturación (VeriFactu) y garantía.

También incluye inventario, portal del cliente, avisos por correo y WhatsApp, agenda, informes, auditoría y copias de seguridad.

| Área | Qué incluye |
|---|---|
| Recepción | Clientes, equipos (12 tipos), alta de tickets `SAT-2026-00001`, resguardo y etiqueta con QR, firma en pantalla, fotos, código de acceso cifrado |
| Taller | Panel del técnico, 15 estados con historial, diagnóstico, ficha técnica, pruebas, tiempos, materiales, solicitudes de piezas, control de calidad |
| Presupuestos | Líneas de mano de obra, piezas, materiales, desplazamiento, servicios y descuentos; IVA configurable; PDF y correo; aceptación o rechazo trazado (portal, enlace público o personal) |
| Facturación | Numeración correlativa por serie, cobros, facturas rectificativas, PDF, registro VeriFactu (huella encadenada, QR y XML) |
| Inventario | Productos, proveedores, movimientos, alertas de stock mínimo, consumo desde los tickets |
| Clientes | Portal con sus reparaciones, presupuestos, facturas y mensajes; seguimiento público con nº de ticket + código |
| Gestión | Panel con KPIs y gráficas, informes PDF, exportación a Excel/CSV, búsqueda global, agenda y citas, garantías |
| Administración | Usuarios y roles, plantillas de mensajes, datos de empresa y logotipo, auditoría, copias de seguridad, RGPD |

Roles: **Administrador**, **Recepción**, **Técnico**, **Responsable técnico** y **Cliente**. Los permisos se comprueban en el servidor y la interfaz solo muestra lo que cada rol puede usar (matriz en [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md#4-roles-y-permisos-rbac)).

## Tecnología

| Capa | Tecnología |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS 4, TanStack Query, Recharts |
| Backend | Node.js 22, Express 5, TypeScript, Zod, API REST |
| Datos | PostgreSQL 16, Prisma 7 |
| Seguridad | Sesiones en base de datos (cookie `httpOnly`), CSRF, Argon2id, AES-256-GCM |
| Documentos | PDFKit (resguardos, presupuestos, facturas, informes), códigos QR |

Estructura del repositorio:

```
apps/api      API REST, tareas programadas, PDFs, integraciones (Prisma en apps/api/prisma)
apps/web      Aplicación web (personal y portal del cliente)
docker/       Script de arranque del contenedor
docs/         Arquitectura, API, integraciones, operación, seguridad y RGPD
```

## Puesta en marcha con Docker (recomendada para producción)

Requisitos: Docker con Compose v2.

1. Copie la configuración y complétela:

   ```bash
   cp .env.docker.example .env
   ```

   Rellene como mínimo:

   - `POSTGRES_PASSWORD`;
   - `DATA_ENCRYPTION_KEY` (genérela con `openssl rand -base64 32` y guárdela a salvo);
   - `APP_URL`;
   - los datos `SEED_*` de la empresa y del administrador.

2. Construya y arranque:

   ```bash
   docker compose up -d --build
   ```

   El contenedor aplica las migraciones, carga los datos iniciales la primera vez y sirve la aplicación en `http://localhost:8080` (puerto `HTTP_PORT`).

3. Si no indicó `SEED_ADMIN_PASSWORD`, la contraseña inicial del administrador aparece en el registro, y se pide cambiarla en el primer acceso:

   ```bash
   docker compose logs app | grep -A2 "Usuario administrador"
   ```

En producción publique la aplicación tras un proxy inverso con HTTPS. Consulte [docs/OPERACION.md](docs/OPERACION.md) para HTTPS, actualizaciones, copias de seguridad y restauración.

## Entorno de desarrollo

Requisitos: Node.js 22 o superior y PostgreSQL 14 o superior (para las copias de seguridad, `pg_dump` de la misma versión mayor que el servidor).

1. Cree la base de datos:

   ```bash
   sudo -u postgres psql -c "CREATE ROLE satgest LOGIN PASSWORD 'cambie_esta_clave' CREATEDB;"
   ```

   ```bash
   sudo -u postgres createdb -O satgest satgest
   ```

2. Instale las dependencias:

   ```bash
   npm install
   ```

3. Configure la API copiando `apps/api/.env.example` a `apps/api/.env`. Rellene `DATABASE_URL` y `DATA_ENCRYPTION_KEY` (`openssl rand -base64 32`), y opcionalmente `SEED_ADMIN_PASSWORD`:

   ```bash
   cp apps/api/.env.example apps/api/.env
   ```

4. Cree las tablas y los datos iniciales: empresa, tipos de IVA, categorías de equipos, plantillas de mensajes y administrador. Sin `SEED_ADMIN_PASSWORD`, la contraseña se muestra en consola.

   ```bash
   npm run db:deploy
   ```

   ```bash
   npm run db:seed
   ```

5. Arranque la API (puerto 4000) y la web (puerto 5173, con proxy de `/api`):

   ```bash
   npm run dev
   ```

Abra `http://localhost:5173`. El administrador por defecto es `admin@satgest.local` (configurable con `SEED_ADMIN_EMAIL`).

### Scripts

| Comando | Qué hace |
|---|---|
| `npm run dev` | API con recarga automática y web con Vite |
| `npm run build` | Genera el cliente Prisma, compila la API (`apps/api/dist`) y la web (`apps/web/dist`) |
| `npm start` | Arranca la API compilada; con `SERVE_WEB=true` sirve también la web |
| `npm run db:migrate` | Crea una migración nueva a partir de cambios en `schema.prisma` (solo desarrollo) |
| `npm run db:deploy` | Aplica las migraciones pendientes (producción) |
| `npm run db:seed` | Datos iniciales; es idempotente y no sobrescribe datos existentes |
| `npm run typecheck` | Comprobación de tipos de la API y de la web |
| `npm test` | Pruebas de integración de la API |

## Pruebas

Las pruebas (Vitest + Supertest, en `apps/api/tests`) usan una base de datos real dedicada. Su nombre debe contener `test`: el arranque de las pruebas se niega a usar otra base.

1. Cree la base de pruebas:

   ```bash
   sudo -u postgres createdb -O satgest satgest_test
   ```

2. Ejecute las pruebas. Por defecto usan la base de `DATABASE_URL` (`apps/api/.env`) con el sufijo `_test`; puede indicar otra con `TEST_DATABASE_URL`.

   ```bash
   npm test
   ```

Las pruebas aplican las migraciones y el seed sin borrar datos, y cubren:

- autenticación, bloqueo por intentos y permisos por rol;
- numeración de tickets y la máquina de estados (control de calidad, entrega);
- cifrado, revelado auditado y borrado de códigos de acceso;
- totales de presupuestos y su aceptación pública;
- cadena VeriFactu (vector oficial de la AEAT), inmutabilidad de facturas emitidas, cobros y rectificativas;
- aislamiento entre clientes en el portal;
- inventario, plantillas de mensajes, conciliación de copias, tareas programadas y anonimización RGPD.

## Documentación

- [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md): arquitectura, modelo de datos, estados, roles y permisos.
- [docs/API.md](docs/API.md): convenciones de la API REST y lista de endpoints.
- [docs/INTEGRACIONES.md](docs/INTEGRACIONES.md): correo (SMTP), WhatsApp Business, VeriFactu, almacenamiento S3 y plantillas de mensajes.
- [docs/OPERACION.md](docs/OPERACION.md): despliegue, HTTPS, actualizaciones, copias de seguridad y restauración, tareas programadas, registros.
- [docs/SEGURIDAD_RGPD.md](docs/SEGURIDAD_RGPD.md): medidas de seguridad y de protección de datos.
