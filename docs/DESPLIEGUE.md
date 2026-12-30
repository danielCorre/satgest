# Despliegue: GitHub Pages + Firebase

SATGest no necesita servidor propio:

```
Navegador ──► GitHub Pages              https://<usuario>.github.io/satgest/
   │          (apps/web compilada: interfaz del personal, portal, seguimiento,
   │           formulario de entrada, PDF, copias de seguridad)
   │
   └────────► Firebase (plan Spark, gratuito)
                ├── Authentication   cuentas del personal y de los clientes del portal
                └── Cloud Firestore  datos, protegidos por las reglas de firestore.rules
```

La configuración web de Firebase (`apps/web/src/firebase-config.ts`) es pública por diseño: identifica el proyecto, pero no da acceso a nada. La protección la dan el inicio de sesión y las **reglas de seguridad de Firestore**, que se comprueban en los servidores de Google en cada lectura y escritura.

## 1. Crear el proyecto de Firebase

1. Entre en la [consola de Firebase](https://console.firebase.google.com/) con una cuenta de Google de la entidad y pulse **Crear un proyecto**. Puede desactivar Google Analytics.
2. El proyecto se crea en el plan **Spark** (gratuito, sin tarjeta). No hace falta cambiarlo.

## 2. Activar el inicio de sesión

1. **Compilación → Authentication → Comenzar**.
2. En **Método de acceso**, active **Correo electrónico/contraseña** (sin «vínculo de correo electrónico»).
3. En **Configuración → Dominios autorizados**, pulse **Añadir dominio** y escriba el dominio de GitHub Pages, por ejemplo `danielcorre.github.io` (sin `https://` ni ruta).
4. Opcional, recomendado: en **Plantillas**, revise el correo de **Restablecimiento de contraseña** (se usa también para la invitación inicial):
   - idioma de la plantilla: español;
   - nombre del remitente: el de la entidad;
   - **Personalizar URL de acción**: `https://<usuario>.github.io/satgest/accion`. Así el enlace del correo abre la página de la aplicación para elegir la contraseña (con la misma política: 10 caracteres, letras y números). Si no lo personaliza, Firebase muestra su propia página.

## 3. Crear la base de datos

1. **Compilación → Firestore Database → Crear base de datos**.
2. Ubicación: una de Europa (por ejemplo `eur3 (europe-west)` o `europe-southwest1` Madrid). No se puede cambiar después.
3. Empiece en **modo de producción** (todo cerrado).
4. Abra la pestaña **Reglas**, sustituya el contenido por el del archivo [`firestore.rules`](../firestore.rules) del repositorio y pulse **Publicar**.

   Alternativa con la línea de comandos (desde la carpeta del repositorio):

   ```bash
   npx firebase login
   ```

   ```bash
   npx firebase deploy --only firestore --project ID-DE-SU-PROYECTO
   ```

   Repita este paso cada vez que cambie `firestore.rules`.

## 4. Conectar la web con el proyecto

1. En **Configuración del proyecto (rueda dentada) → General → Tus apps**, pulse el icono **</>** (web), ponga un nombre (por ejemplo `satgest-web`) y **no** active Firebase Hosting.
2. Copie los valores de `firebaseConfig` en [`apps/web/src/firebase-config.ts`](../apps/web/src/firebase-config.ts):

   ```ts
   export const FIREBASE_CONFIG: FirebaseOptions = {
     apiKey: 'AIza…',
     authDomain: 'su-proyecto.firebaseapp.com',
     projectId: 'su-proyecto',
     storageBucket: 'su-proyecto.firebasestorage.app',
     messagingSenderId: '1234567890',
     appId: '1:1234567890:web:abcdef',
   };
   ```

3. Guarde el cambio en la rama `main` del repositorio.

Mientras el archivo esté vacío, la web muestra «Falta conectar la base de datos».

## 5. Publicar en GitHub Pages

1. En GitHub, **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. El flujo **Publicar la web en GitHub Pages** (`.github/workflows/pages.yml`) se ejecuta en cada cambio de `main` que afecte a `apps/web`. También puede lanzarlo a mano desde la pestaña **Actions**.
3. La web queda en `https://<usuario>.github.io/<repositorio>/`. Con dominio propio, cree la variable de Actions `SATGEST_BASE_PATH` con el valor `/`.

Si el repositorio es privado, GitHub Pages requiere un plan de pago de GitHub.

## 6. Instalación inicial

1. Abra la web. Con la base de datos vacía aparece **Instalación inicial**.
2. Indique el nombre de la entidad, su nombre, correo y contraseña. Se crean la cuenta de administración y la configuración por defecto (sede central, departamentos, tipos de IVA, tipos de equipo y plantillas de mensajes). Las reglas impiden repetir la instalación.
3. Hágalo justo después de publicar: hasta entonces, la primera persona que abra la web podría instalarla.
4. En **Administración → Configuración**:
   - complete los datos de la entidad (CIF, dirección, teléfono, correo, web) y el logotipo; aparecen en la aplicación, los PDF y los mensajes;
   - revise las condiciones de los presupuestos y el texto de protección de datos.
5. En **Administración → Usuarios**, dé de alta al personal con una contraseña inicial; se les pedirá cambiarla en su primer acceso.

## Desarrollo y pruebas sin tocar el proyecto real

Los emuladores de Firebase reproducen Authentication y Firestore en local con las mismas reglas. Requieren Java 25 o superior.

```bash
npm run dev:local
```

```bash
npm test
```

## Retirar la versión con servidor

La versión anterior (API Node.js + PostgreSQL) se conserva en la rama `version-servidor`. Si la tenía publicada en Render u otro servicio, puede eliminar el servicio web y la base de datos una vez que la versión de Firebase esté en marcha y haya recuperado los datos que necesite.
