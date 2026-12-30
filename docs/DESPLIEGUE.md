# Despliegue: web en GitHub Pages y API en un servidor

GitHub Pages solo publica archivos estáticos: no ejecuta código de servidor ni guarda datos. Por eso SATGest se publica en dos partes:

```
Navegador ──► GitHub Pages            https://<usuario>.github.io/satgest/
   │          (apps/web compilada: interfaz del personal, portal, seguimiento,
   │           formulario de entrada de tickets)
   │
   └────────► API en un servidor      https://satgest-api.onrender.com/api
              (apps/api: datos, permisos, PDF, correos, tareas programadas)
                 ├── PostgreSQL 16
                 └── Almacenamiento S3 (fotos, firmas, adjuntos)
```

El código de la web es público en GitHub Pages, pero no contiene datos ni credenciales: solo la dirección de la API. Todo lo demás está en el servidor, protegido por usuario y contraseña.

## Qué necesita

| Servicio | Para qué | Notas |
|---|---|---|
| Repositorio de GitHub | Código y GitHub Pages | Con un repositorio privado, GitHub Pages requiere un plan de pago de GitHub |
| Servidor para la API | Render (blueprint incluido), Railway o un VPS con Docker | El plan gratuito de Render se detiene tras 15 minutos sin uso |
| PostgreSQL 14 o superior | Base de datos | Render la crea con el blueprint; también sirve Neon, Supabase o una propia |
| Almacenamiento compatible con S3 | Fotos, firmas y documentos | Cloudflare R2, AWS S3, Wasabi… Imprescindible si el disco del servidor no es persistente (Render) |
| Servidor de correo SMTP | Avisos a clientes y contraseñas | Opcional; sin él los envíos quedan como «No configurado» |

## 1. Publicar la API en Render

1. Cree el almacenamiento de archivos. Con Cloudflare R2, por ejemplo:
   1. Cree un bucket privado (por ejemplo `satgest-archivos`).
   2. Cree un token de API con permiso de lectura y escritura sobre ese bucket.
   3. Anote el identificador de clave, la clave secreta y el punto de acceso, del tipo `https://<cuenta>.r2.cloudflarestorage.com`.
2. En Render, **New → Blueprint** y seleccione este repositorio. Render lee `render.yaml` y crea:
   - el servicio `satgest-api`, con el `Dockerfile` del repositorio;
   - la base de datos `satgest-db` (PostgreSQL 16).
3. Render pide los valores marcados como `sync: false`:

   | Variable | Valor |
   |---|---|
   | `APP_URL` | Dirección de la web en GitHub Pages, **con** la ruta del repositorio y sin barra final: `https://<usuario>.github.io/satgest` |
   | `SEED_ADMIN_EMAIL` | Correo del primer administrador |
   | `SEED_ADMIN_PASSWORD` | Contraseña inicial (10 caracteres o más, con letras y números). Vacía: se genera una y aparece en el registro |
   | `SEED_COMPANY_TAX_ID` | CIF de la fundación |
   | `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Datos del bucket |
   | `S3_ENDPOINT` | Punto de acceso de R2, Wasabi o MinIO. Vacío con AWS S3 |
   | `S3_REGION` | `auto` en R2; la región del bucket en AWS (`eu-west-1`…) |
   | `SMTP_*` | Opcional, ver [INTEGRACIONES.md](INTEGRACIONES.md) |

4. Al terminar el despliegue, compruebe que la API responde:

   ```bash
   curl https://satgest-api.onrender.com/api/health
   ```

5. **Guarde una copia de `DATA_ENCRYPTION_KEY`**: Render la genera al crear el servicio y está en **Environment**. Sin ella no se pueden descifrar los códigos de acceso a los equipos si hubiera que restaurar la base de datos en otro sitio.

En cada arranque, el contenedor aplica las migraciones pendientes y carga los datos iniciales que falten. Esa carga no modifica datos existentes, así que repetirla en cada despliegue no tiene efecto.

## 2. Publicar la web en GitHub Pages

1. En GitHub, abra el repositorio y vaya a **Settings → Pages**. En **Build and deployment → Source**, elija **GitHub Actions**.
2. En **Settings → Secrets and variables → Actions → Variables**, cree la variable de repositorio:

   | Variable | Valor |
   |---|---|
   | `SATGEST_API_URL` | Dirección de la API **sin** `/api`, por ejemplo `https://satgest-api.onrender.com` |
   | `SATGEST_BASE_PATH` | Opcional. Por defecto `/<nombre-del-repositorio>/`. Ponga `/` si usa un dominio propio para Pages |

3. En la pestaña **Actions**, abra **Publicar la web en GitHub Pages** y pulse **Run workflow**. A partir de ahí la web se vuelve a publicar sola con cada cambio en `apps/web` de la rama `main`.
4. Abra `https://<usuario>.github.io/satgest/` e inicie sesión con el administrador del paso anterior.

Mientras `SATGEST_API_URL` no exista, el flujo se omite en lugar de publicar una web sin API.

## 3. Comprobación final

- Inicie sesión y abra una reparación: deben verse las fotos y abrirse los PDF.
- En **Entrada web**, cree un enlace y ábralo en una ventana privada: el formulario debe cargar y, al enviarlo, la solicitud aparece en **Reparaciones** con el distintivo «Web».
- En **Administración → Configuración → Integraciones**, revise el estado del correo y del almacenamiento.
- Envíe un correo de prueba: los enlaces deben apuntar a `https://<usuario>.github.io/satgest/…`.

## Cómo funciona la sesión con la web en otro dominio

La web (`github.io`) y la API (`onrender.com`) están en dominios distintos, y los navegadores bloquean las cookies de terceros (Safari siempre). Por eso, cuando la web se compila con `VITE_API_URL`:

- al iniciar sesión, la API entrega un token de sesión que la web guarda en ese navegador y envía en la cabecera `Authorization: Bearer`;
- la sesión sigue registrada en la base de datos: caduca por inactividad (`SESSION_IDLE_MINUTES`) y por duración máxima (`SESSION_ABSOLUTE_HOURS`), y **Cerrar sesión** la invalida en el servidor;
- la API solo acepta peticiones del navegador desde el origen de `APP_URL` (CORS) y de los indicados en `CORS_ORIGINS`;
- la web incluye una política de seguridad de contenidos que solo permite ejecutar sus propios scripts y conectar con la API;
- los PDF y las fotos se descargan con la sesión y se muestran en la propia web.

En ordenadores compartidos, cierre siempre la sesión al terminar.

## Dominio propio (opcional)

Con un dominio de la fundación, por ejemplo `sat.fundacionjuan23.org` para la web y `api.sat.fundacionjuan23.org` para la API:

1. En **Settings → Pages → Custom domain** indique `sat.fundacionjuan23.org` y cree en su DNS el registro `CNAME` que indica GitHub. Active **Enforce HTTPS**.
2. Cambie la variable `SATGEST_BASE_PATH` a `/` y `SATGEST_API_URL` a `https://api.sat.fundacionjuan23.org`.
3. En Render, añada el dominio de la API en **Settings → Custom Domains** y cambie `APP_URL` a `https://sat.fundacionjuan23.org`.
4. Vuelva a ejecutar el flujo de GitHub Pages.

## Otras opciones de servidor para la API

### Railway

1. **New Project → Deploy from GitHub repo**: Railway detecta el `Dockerfile`.
2. Añada una base de datos **PostgreSQL** al proyecto y enlace su `DATABASE_URL` al servicio.
3. Defina las variables:
   - `APP_URL`, `SERVE_WEB=false` y `TRUST_PROXY=1`;
   - `DATA_ENCRYPTION_KEY`, que se genera con `openssl rand -base64 32`;
   - `SEED_*`, `S3_*` y `SMTP_*`.

   Railway permite un volumen persistente en `/data`; con él puede usar `STORAGE_DRIVER=local`.
4. En **Settings → Networking**, genere un dominio público y úselo como `SATGEST_API_URL`.

### Servidor propio (VPS) con Docker

Siga [OPERACION.md](OPERACION.md) con estos cambios en `.env`:

```bash
APP_URL=https://<usuario>.github.io/satgest
SERVE_WEB=false
TRUST_PROXY=1
```

Publique la API tras un proxy con HTTPS: GitHub Pages usa HTTPS y el navegador bloquea las llamadas a una API sin cifrar.

También puede prescindir de GitHub Pages y servir la web desde el mismo contenedor (`SERVE_WEB=true`). En ese modo la sesión usa cookie `httpOnly` y protección CSRF.

## Actualizaciones

- **Web:** cada cambio en `main` que toque `apps/web` se publica automáticamente en GitHub Pages.
- **API:** Render vuelve a desplegar con cada cambio en `main` (salvo que desactive **Auto-Deploy**). El contenedor aplica las migraciones al arrancar.
- Si un cambio afecta a la web y a la API, despliegue antes la API.

## Solución de problemas

| Síntoma | Causa probable |
|---|---|
| La web carga pero el acceso indica un error de conexión | `SATGEST_API_URL` mal escrita, o la API de Render detenida por inactividad: espere un minuto y reintente |
| La consola del navegador muestra un error de CORS | `APP_URL` de la API no coincide con el origen de la web (`https://<usuario>.github.io`); revise mayúsculas y el protocolo |
| Página en blanco y errores 404 de archivos `.js` | `SATGEST_BASE_PATH` no corresponde a la ruta real de la web |
| Los enlaces de los correos o los QR llevan a otra dirección | `APP_URL` de la API |
| Las fotos dejan de verse tras un despliegue en Render | `STORAGE_DRIVER=local` en un disco no persistente: configure S3 |
| Las rutas profundas (por ejemplo `/satgest/tickets/…`) responden con estado 404 | Es lo esperado: GitHub Pages sirve `404.html`, que es la propia aplicación, y la página funciona con normalidad |
