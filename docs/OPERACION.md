# SATGest · Guía de operación

Instalación en un servidor propio, publicación con HTTPS, actualizaciones, copias de seguridad, restauración y mantenimiento.

Para publicar la web en GitHub Pages y la API en Render o Railway, siga [DESPLIEGUE.md](DESPLIEGUE.md). Las copias de seguridad, la restauración y las tareas programadas de esta guía se aplican igual.

## Requisitos

| Componente | Versión |
|---|---|
| Docker | Docker Engine con Compose v2 (instalación recomendada) |
| Node.js | 22 o superior (instalación directa) |
| PostgreSQL | 14 o superior; la imagen de Compose usa 16 |
| `pg_dump` / `pg_restore` | Misma versión mayor que el servidor PostgreSQL (la imagen Docker incluye la 16) |

Para un taller pequeño basta un servidor con 2 vCPU, 2 GB de RAM y disco para las fotos y las copias.

## Variables imprescindibles

| Variable | Para qué |
|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL (con Compose se construye a partir de `POSTGRES_PASSWORD`) |
| `DATA_ENCRYPTION_KEY` | Clave AES-256 que cifra los códigos de acceso a los equipos; se genera con `openssl rand -base64 32` |
| `APP_URL` | URL con la que los usuarios abren la aplicación web (con GitHub Pages, incluida la ruta del repositorio); se usa en los enlaces de los correos, los QR, los enlaces de entrada de tickets, CORS y la política de cookies |
| `TRUST_PROXY` | Número de proxies inversos delante de la aplicación (normalmente `1`) |

> **Guarde `DATA_ENCRYPTION_KEY` fuera del servidor** (gestor de contraseñas de la empresa).
>
> - Si se pierde, los códigos de acceso guardados no se pueden recuperar.
> - No la cambie con datos existentes: la aplicación no tiene rotación de clave, y los códigos cifrados con la anterior dejarían de poder leerse.
> - Las copias de seguridad necesitan la misma clave para leer esos códigos.

La lista completa de variables, comentada, está en `apps/api/.env.example`.

## Instalación con Docker Compose

1. Copie la configuración:

   ```bash
   cp .env.docker.example .env
   ```

   Complete `.env`:

   - `POSTGRES_PASSWORD`: use solo letras y números, porque va dentro de una URL. Puede generarla con:

     ```bash
     openssl rand -hex 24
     ```

   - `DATA_ENCRYPTION_KEY`;
   - `APP_URL` y `HTTP_PORT`;
   - `SEED_ADMIN_EMAIL` y `SEED_ADMIN_PASSWORD` (al menos 10 caracteres, con letras y números). Si deja la contraseña vacía, se genera una aleatoria que aparece en el registro.
   - `SEED_COMPANY_*`: datos de la empresa, editables luego en Configuración.

2. Arranque:

   ```bash
   docker compose up -d --build
   ```

   Se crean dos servicios y dos volúmenes:

   - `db`: PostgreSQL 16, con los datos en el volumen `pgdata`;
   - `app`: API y aplicación web, con los archivos, las copias de seguridad y la marca de primera carga en el volumen `appdata` (`/data` en el contenedor).

3. En cada arranque, `app`:

   1. aplica las migraciones pendientes;
   2. la primera vez, carga los datos iniciales (empresa, tipos de IVA, categorías de equipo, plantillas de mensajes, administrador);
   3. sirve la aplicación en el puerto 4000 del contenedor, publicado en `HTTP_PORT`.

   Si generó la contraseña inicial, consúltela con:

   ```bash
   docker compose logs app | grep -A2 "Usuario administrador"
   ```

   Se pide cambiarla en el primer acceso.

4. Compruebe el estado. El servicio `app` debe aparecer como `healthy`:

   ```bash
   docker compose ps
   ```

Si prefiere aplicar las migraciones o los datos iniciales por separado, desactívelos en el arranque con `RUN_MIGRATIONS=false` o `RUN_SEED=false` y láncelos a mano:

```bash
docker compose run --rm app migrate
```

```bash
docker compose run --rm app seed
```

## Instalación directa (sin Docker)

1. Instale Node.js 22, PostgreSQL y su cliente (`pg_dump`).

2. Cree el usuario y la base de datos:

   ```bash
   sudo -u postgres psql -c "CREATE ROLE satgest LOGIN PASSWORD 'clave_larga';"
   ```

   ```bash
   sudo -u postgres createdb -O satgest satgest
   ```

3. Instale las dependencias y compile, desde la raíz del proyecto:

   ```bash
   npm ci
   ```

   ```bash
   npm run build
   ```

4. Cree `apps/api/.env` a partir de `apps/api/.env.example` con:

   - `NODE_ENV=production`;
   - `SERVE_WEB=true` (la API sirve la web compilada);
   - rutas absolutas en `STORAGE_DIR` y `BACKUP_DIR`.

5. Aplique las migraciones y cargue los datos iniciales:

   ```bash
   npm run db:deploy
   ```

   ```bash
   npm run db:seed
   ```

6. Ejecute la aplicación como servicio. La API lee `apps/api/.env` desde su directorio de trabajo. Ejemplo para systemd (`/etc/systemd/system/satgest.service`):

   ```ini
   [Unit]
   Description=SATGest
   After=network.target postgresql.service

   [Service]
   User=satgest
   WorkingDirectory=/opt/satgest/apps/api
   ExecStart=/usr/bin/node dist/index.js
   Restart=on-failure
   NoNewPrivileges=true
   ProtectSystem=strict
   ProtectHome=true
   PrivateTmp=true
   ReadWritePaths=/var/lib/satgest

   [Install]
   WantedBy=multi-user.target
   ```

   Con `STORAGE_DIR=/var/lib/satgest/storage` y `BACKUP_DIR=/var/lib/satgest/backups`, propiedad del usuario `satgest`. Actívelo:

   ```bash
   sudo systemctl enable --now satgest
   ```

## Publicación con HTTPS

En producción, publique la aplicación detrás de un proxy inverso con TLS y configure:

```ini
APP_URL=https://sat.su-dominio.es
TRUST_PROXY=1
```

Con `APP_URL` en `https://`, la aplicación:

- marca la cookie de sesión como `Secure`;
- envía HSTS;
- pide al navegador que use siempre HTTPS.

Con `TRUST_PROXY`, la auditoría y los límites de peticiones usan la IP real del cliente.

Con Docker, publique el puerto solo en local para que no se pueda entrar saltándose el proxy:

```ini
HTTP_PORT=127.0.0.1:8080
```

**Caddy** obtiene y renueva el certificado solo:

```
sat.su-dominio.es {
    reverse_proxy 127.0.0.1:8080
}
```

**Nginx**:

```nginx
server {
    listen 80;
    server_name sat.su-dominio.es;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name sat.su-dominio.es;
    ssl_certificate     /etc/letsencrypt/live/sat.su-dominio.es/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/sat.su-dominio.es/privkey.pem;

    client_max_body_size 160m;   # hasta 10 fotos de 15 MB por subida

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

**Uso solo en la red local**: la aplicación funciona por HTTP con una IP (`APP_URL=http://192.168.1.10:8080`). En ese caso no se activan la cookie `Secure` ni HSTS, para no impedir el acceso, y el registro avisa de que el tráfico viaja sin cifrar. Úselo solo en una red de confianza.

## Actualizaciones

Antes de actualizar, haga una copia de seguridad (Administración → Auditoría y copias → Copias de seguridad) y descárguela.

**Docker**: con el código nuevo en el directorio, ejecute lo siguiente. Las migraciones se aplican solas al arrancar.

```bash
docker compose up -d --build
```

**Instalación directa**:

```bash
npm ci
```

```bash
npm run build
```

```bash
npm run db:deploy
```

```bash
sudo systemctl restart satgest
```

Las migraciones van en orden y no se pueden deshacer automáticamente. Si una actualización falla, restaure la copia previa y vuelva a la versión anterior del código.

## Copias de seguridad

Se gestionan en **Administración → Auditoría y copias → Copias de seguridad** (permiso de Administrador).

Cada copia es un archivo `satgest-AAAA-MM-DDTHH-MM-SS[-auto].tar.gz` en `BACKUP_DIR` (con Docker, `/data/backups` en el volumen `appdata`). Contiene:

| Elemento | Contenido |
|---|---|
| `database.dump` | Volcado completo de PostgreSQL (`pg_dump`, formato custom) |
| `storage/` | Fotos, firmas y documentos, solo con almacenamiento local (`STORAGE_DRIVER=local`). Con S3, haga copia del bucket con las herramientas del proveedor |
| `manifest.json` | Fecha, tipo de almacenamiento e indicación de si incluye archivos |

Tipos de copia:

- **Manual**: botón «Crear copia ahora»; se puede descargar desde la misma pantalla.
- **Automática**: active «Realizar una copia automática cada día» y elija la hora (hora peninsular) y cuántas copias automáticas conservar. Las más antiguas se borran solas; las manuales no se borran nunca automáticamente.

Recomendaciones:

- Guarde copias **fuera del servidor**: otro disco, almacenamiento en la nube o un NAS, y al menos una fuera de la oficina.
- Las copias **no van cifradas** y contienen datos personales. Guárdelas en un destino cifrado y con acceso restringido. Los códigos de acceso van cifrados dentro de la copia y solo se leen con `DATA_ENCRYPTION_KEY`.
- Pruebe a restaurar una copia de vez en cuando en un entorno aparte.

## Restauración

La restauración sustituye **todos** los datos actuales por los de la copia. Antes, detenga la aplicación para que nadie trabaje mientras tanto. Si puede, haga además una copia del estado actual.

### Con Docker

Sustituya `FICHERO` por el nombre del archivo de copia, que debe estar en el volumen (`/data/backups`). Para subir uno desde fuera:

```bash
docker compose cp ./satgest-2026-12-01T02-00-00-auto.tar.gz app:/data/backups/
```

1. Detenga la aplicación:

   ```bash
   docker compose stop app
   ```

2. Restaure la base de datos y los archivos:

   ```bash
   docker compose run --rm --no-deps --entrypoint sh app -c 'set -e; F=/data/backups/FICHERO; mkdir -p /tmp/r; tar -xzf "$F" -C /tmp/r database.dump; pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction -d "$DATABASE_URL" /tmp/r/database.dump; if tar -tzf "$F" storage >/dev/null 2>&1; then find /data/storage -mindepth 1 -delete; tar -xzf "$F" -C /data storage; fi'
   ```

3. Vuelva a arrancar:

   ```bash
   docker compose start app
   ```

### Instalación directa

Use rutas absolutas. `DATABASE_URL` no debe llevar parámetros propios de Prisma (`?schema=…`).

1. Detenga la aplicación:

   ```bash
   sudo systemctl stop satgest
   ```

2. Extraiga la copia en un directorio temporal:

   ```bash
   mkdir -p /tmp/restaurar && tar -xzf /var/lib/satgest/backups/FICHERO -C /tmp/restaurar
   ```

3. Restaure la base de datos:

   ```bash
   pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction -d "postgresql://satgest:CLAVE@localhost:5432/satgest" /tmp/restaurar/database.dump
   ```

4. Si la copia incluye archivos (carpeta `storage`), sustituya los actuales:

   ```bash
   find /var/lib/satgest/storage -mindepth 1 -delete && cp -a /tmp/restaurar/storage/. /var/lib/satgest/storage/
   ```

5. Vuelva a arrancar y borre los temporales:

   ```bash
   sudo systemctl start satgest && rm -rf /tmp/restaurar
   ```

### Tras restaurar

- `--single-transaction` hace que, si algo falla, la base de datos quede como estaba.
- Al abrir la pantalla de copias, la aplicación concilia su lista con los archivos del disco:
  - la copia que estaba «en curso» al hacer el volcado pasa a completada (cuando su archivo lleva más de 2 minutos escrito);
  - los archivos que no constan en la base de datos se añaden;
  - los registros cuyo archivo ya no existe se marcan con error.
- Las sesiones abiertas son las que existían en la copia: los usuarios pueden tener que volver a iniciar sesión.

## Tareas programadas

La API ejecuta cada 5 minutos, en segundo plano, estas tareas:

| Tarea | Qué hace |
|---|---|
| Caducidad de presupuestos | Los presupuestos enviados cuya validez ha vencido pasan a «Caducado» |
| Reparaciones retrasadas | Avisa al técnico asignado y a los responsables técnicos de las reparaciones que superan la fecha estimada, una vez por ticket |
| Borrado de códigos de acceso | Elimina los códigos de equipos entregados o cancelados cuando pasa el plazo de «Conservar códigos de acceso tras entrega» (RGPD) |
| Limpieza de sesiones | Elimina las sesiones y los enlaces de un solo uso caducados o cerrados hace más de 30 días |
| Reintento de envíos | Reintenta correos y WhatsApp fallidos (5 intentos en 48 h) |
| Copia automática | La copia diaria a la hora configurada, si está activada |

Con varias instancias de la API, todas pueden tener `SCHEDULER_ENABLED=true`: un bloqueo de PostgreSQL garantiza que solo una ejecuta cada ronda. Para desactivarlas en una instancia, use `SCHEDULER_ENABLED=false`.

## Registros y monitorización

- La API escribe registros en la salida estándar: JSON en producción y texto legible en desarrollo. El nivel se ajusta con `LOG_LEVEL` (`info`, `warn`, `error`, `debug`). Las cookies, contraseñas y códigos de acceso nunca aparecen en los registros.
- Para consultarlos:

  ```bash
  docker compose logs -f app
  ```

  ```bash
  journalctl -u satgest -f
  ```

- `GET /api/health` responde `200 {"status":"ok"}` si la API está en marcha y llega a la base de datos, y un error si no. Lo usa el `HEALTHCHECK` de la imagen Docker y sirve para cualquier monitor externo.
- La auditoría (Administración → Auditoría y copias) registra los inicios de sesión, los cambios de datos, las visualizaciones de códigos de acceso, los envíos a la AEAT, etc., con usuario, fecha e IP.

Avisos conocidos que no requieren acción:

- `DeprecationWarning: Calling client.query() when the client is already executing a query`: lo genera el adaptador de PostgreSQL de Prisma al ejecutar internamente varias consultas de una transacción. No afecta a los datos.
- Al instalar dependencias, npm muestra avisos de paquetes obsoletos que son dependencias internas de `exceljs`.

## Varias instancias

La API no guarda estado en memoria (las sesiones están en PostgreSQL), así que se pueden ejecutar varias instancias detrás de un balanceador. Para ello:

- use almacenamiento S3 (`STORAGE_DRIVER=s3`) o un disco compartido para `STORAGE_DIR`;
- comparta `BACKUP_DIR`, o haga las copias desde una sola instancia;
- use la misma `DATA_ENCRYPTION_KEY` y la misma configuración en todas.
