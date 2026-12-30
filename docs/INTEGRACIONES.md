# SATGest · Integraciones externas

Las integraciones que necesitan credenciales funcionan en cuanto se configuran: no hay datos simulados. Las credenciales se ponen **solo** en el archivo de entorno del servidor:

- `apps/api/.env` en una instalación directa;
- `.env` de la raíz con Docker Compose.

Nunca se guardan en la base de datos ni llegan al navegador. Tras cambiar el archivo, reinicie la API (con Docker: `docker compose up -d`).

En **Configuración → Integraciones** (Administrador) se ve el estado de cada una:

- correo: configurado o no, con comprobación de la conexión y envío de un correo de prueba;
- WhatsApp;
- VeriFactu y su certificado;
- almacenamiento de archivos.

Todos los envíos quedan en **Comunicaciones** con su estado:

| Estado | Significado |
|---|---|
| Pendiente | En cola |
| Enviado | Entregado al servidor de correo o a WhatsApp |
| Error | El envío falló; se guarda el mensaje del proveedor |
| No configurado | El canal no está configurado; el mensaje queda registrado y se puede reenviar después |

Los envíos con error se reintentan solos cada 5 minutos, hasta 5 intentos durante 48 horas. También se pueden reenviar a mano desde Comunicaciones.

## 1. Correo electrónico (SMTP)

Sirve para los avisos al cliente (con el PDF del presupuesto o de la factura adjunto), la activación del portal, la recuperación de contraseña y los avisos internos al personal.

```ini
SMTP_HOST=smtp.miproveedor.es
SMTP_PORT=587
SMTP_SECURE=false          # true solo para el puerto 465 (TLS implícito); con 587 se usa STARTTLS
SMTP_USER=sat@su-dominio.es
SMTP_PASSWORD=…
SMTP_FROM="Fundación Juan XXIII <sat@su-dominio.es>"
```

- El canal se considera configurado con `SMTP_HOST` y `SMTP_FROM`. `SMTP_USER` y `SMTP_PASSWORD` solo hacen falta si el servidor exige autenticación.
- **Microsoft 365 / Google Workspace**: use una cuenta con SMTP AUTH habilitado y una contraseña de aplicación, o un servicio de envío (Brevo, Mailgun, Amazon SES, etc.).
- Configure SPF, DKIM y DMARC del dominio de `SMTP_FROM`; si no, muchos correos acabarán en spam.
- Pruebe la configuración en **Configuración → Integraciones**: escriba un destinatario y pulse **«Enviar prueba»**.

Qué avisos recibe cada cliente depende de dos ajustes:

- su **canal preferido** en la ficha (Email, WhatsApp, Ambos o Ninguno);
- los canales activos en **Configuración → Notificaciones**.

Si el cliente prefiere WhatsApp y WhatsApp no está activo, se usa el correo.

## 2. WhatsApp Business (Cloud API de Meta), opcional

1. En [Meta for Developers](https://developers.facebook.com/), cree una aplicación de tipo *Business* y añada el producto **WhatsApp**.
2. Registre y verifique el número de teléfono de la empresa. Anote el **Phone number ID**.
3. Cree un **usuario del sistema** en el Business Manager con permiso `whatsapp_business_messaging` y genere un **token permanente**.
4. Configure el servidor:

   ```ini
   WHATSAPP_TOKEN=EAAG…
   WHATSAPP_PHONE_NUMBER_ID=1234567890
   WHATSAPP_API_VERSION=v21.0
   WHATSAPP_DEFAULT_COUNTRY_CODE=34   # se antepone a los móviles de 9 cifras sin prefijo
   ```

5. Active el canal en **Configuración → Notificaciones**.

### Plantillas aprobadas

WhatsApp solo permite mensajes de texto libre en las **24 horas** siguientes al último mensaje del cliente. Para los avisos que inicia la empresa (presupuesto enviado, equipo listo, etc.) hay que usar **plantillas aprobadas por Meta**.

- En el administrador de WhatsApp, cree una plantilla de categoría *Utilidad*, idioma **español (`es`)**, con dos variables en el cuerpo:
  - `{{1}}`: nombre del cliente;
  - `{{2}}`: el texto del aviso, que SATGest genera con la plantilla WhatsApp del evento (sin saltos de línea; máximo 1000 caracteres).

  Ejemplo:

  ```
  Hola {{1}}, le escribimos de su servicio técnico: {{2}}
  ```

- Cuando Meta la apruebe, escriba su nombre en el campo **«Nombre de la plantilla aprobada en WhatsApp Business»** de cada plantilla WhatsApp, en **Configuración → Notificaciones**. Puede usar la misma plantilla de Meta para todos los eventos.
- Sin nombre de plantilla, el aviso se envía como texto libre y Meta lo rechazará si el cliente no ha escrito en las últimas 24 horas. El error queda en Comunicaciones.

## 3. VeriFactu (AEAT)

Sistema de emisión de facturas verificables del Real Decreto 1007/2023 y la Orden HAC/1177/2024.

### Qué hace SATGest

Al activar **Configuración → Facturación e IVA → Sistema VeriFactu activado**, cada factura emitida:

- recibe la **huella** SHA-256 encadenada con la anterior, según el algoritmo de la AEAT. La implementación reproduce el ejemplo oficial de la AEAT; está cubierta por las pruebas automáticas;
- incluye el **código QR** tributario y la leyenda «VERI*FACTU» en el PDF;
- genera el **XML** `RegistroAlta` dentro del sobre SOAP de remisión, descargable desde la factura;
- queda en estado VeriFactu **Pendiente** hasta su remisión.

Las facturas completas se registran como F1, las simplificadas como F2 y las rectificativas como R4 (R5 si rectifican una simplificada), con referencia a la factura rectificada. Las facturas emitidas no se pueden modificar ni borrar.

### Remisión a la AEAT (necesita certificado)

1. Consiga un certificado electrónico de la empresa (de representante de persona jurídica o de sello), en formato **PKCS#12** (`.p12` / `.pfx`).
2. Colóquelo en el servidor con permisos de lectura solo para el usuario de la aplicación y configure:

   ```ini
   VERIFACTU_ENVIRONMENT=pruebas        # pruebas | produccion
   VERIFACTU_CERT_PATH=/ruta/segura/certificado.p12
   VERIFACTU_CERT_PASSWORD=…
   # Datos del sistema informático que figuran en cada registro:
   VERIFACTU_SOFTWARE_NAME=SATGest
   VERIFACTU_SOFTWARE_ID=SG
   VERIFACTU_SOFTWARE_VERSION=1.0.0
   VERIFACTU_INSTALLATION_NUMBER=1
   VERIFACTU_PRODUCER_NIF=B00000000      # productor del software (declaración responsable)
   VERIFACTU_PRODUCER_NAME=Mi Empresa S.L.
   ```

   Con Docker, monte el certificado como volumen de solo lectura en el servicio `app` de `docker-compose.yml`:

   ```yaml
   volumes:
     - appdata:/data
     - ./secretos/verifactu.p12:/run/secrets/verifactu.p12:ro
   ```

   y use `VERIFACTU_CERT_PATH=/run/secrets/verifactu.p12`.

3. Desde el detalle de una factura, el botón **«Remitir pendientes a la AEAT»** envía en un único lote (máximo 1000) todos los registros pendientes, en orden de emisión. Cada factura queda **Aceptada**, **Rechazada** (con la respuesta de la AEAT) o sigue **Pendiente** si hubo un error de comunicación. Cada envío queda en la auditoría.

### Antes de usarlo en producción

- Haga pruebas completas en el entorno de **pruebas** de la AEAT (`VERIFACTU_ENVIRONMENT=pruebas`) con el certificado real: emisión, rectificativas y remisión.
- El productor del software debe emitir la **declaración responsable** exigida por el reglamento.
- La remisión es manual (botón). Remita los registros al menos una vez al día, y siempre tras emitir facturas. Respete el tiempo de espera entre envíos que indique la AEAT en su respuesta.
- No están implementados los registros de **anulación** ni de **subsanación**. Una factura emitida por error se corrige con una rectificativa, que se registra como un alta normal.

## 4. Almacenamiento de archivos en S3, opcional

Por defecto, las fotos, firmas y documentos se guardan en disco (`STORAGE_DIR`), fuera de la carpeta pública. Para usar un almacenamiento de objetos compatible con S3 (AWS S3, MinIO, Cloudflare R2, Wasabi…):

```ini
STORAGE_DRIVER=s3
S3_BUCKET=satgest-archivos
S3_REGION=eu-west-1
S3_ENDPOINT=                 # solo para proveedores distintos de AWS, p. ej. https://minio.su-dominio.es
S3_ACCESS_KEY_ID=…
S3_SECRET_ACCESS_KEY=…
```

- El bucket debe ser **privado**, sin acceso público ni URLs firmadas. La aplicación descarga cada archivo y lo sirve solo tras comprobar los permisos del usuario.
- Active el **cifrado en reposo** del proveedor (en AWS, SSE-S3 es el predeterminado) y, si es posible, el versionado del bucket.
- Las credenciales necesitan solo `s3:GetObject`, `s3:PutObject` y `s3:DeleteObject` sobre ese bucket.
- Con `STORAGE_DRIVER=s3`, **las copias de seguridad de SATGest no incluyen los archivos**, solo la base de datos. Haga copia del bucket con las herramientas del proveedor (replicación o versionado). Consulte [OPERACION.md](OPERACION.md#copias-de-seguridad).
- Para migrar archivos existentes de disco a S3, copie el contenido de `STORAGE_DIR` al bucket conservando las rutas (por ejemplo, `aws s3 sync ./storage s3://satgest-archivos/`) antes de cambiar `STORAGE_DRIVER`.

## 5. Plantillas de mensajes

En **Configuración → Notificaciones** hay una plantilla por evento y canal (correo y WhatsApp). Cada una se puede activar o desactivar, editar y restaurar a su texto original (botón **«Restaurar texto original»**).

Eventos: equipo registrado, ticket abierto, diagnóstico completado, presupuesto enviado y aprobado, reparación retrasada, reparación terminada, equipo listo para recoger, equipo entregado, factura emitida, mensaje del servicio técnico, acceso al portal y restablecimiento de contraseña.

### Variables

Escriba `{{variable}}` para insertar un dato; el editor tiene botones para insertarlas. Una variable sin valor en ese aviso queda vacía.

| Variable | Contenido |
|---|---|
| `empresa_nombre`, `empresa_telefono`, `empresa_email`, `empresa_direccion` | Datos de la empresa |
| `cliente_nombre` | Nombre del cliente (persona de contacto si es empresa) |
| `ticket_numero`, `ticket_estado`, `ticket_problema` | Número, estado y avería del ticket |
| `fecha_entrada`, `fecha_estimada` | Fecha de recepción y fecha estimada |
| `codigo_seguimiento`, `enlace_seguimiento` | Código y enlace de consulta pública |
| `equipo`, `equipo_serie` | Marca y modelo, número de serie |
| `diagnostico`, `observaciones` | Diagnóstico y observaciones públicas |
| `presupuesto_numero`, `presupuesto_total`, `presupuesto_validez` | Datos del presupuesto |
| `factura_numero`, `factura_total`, `factura_vencimiento` | Datos de la factura |
| `portal_url` | Dirección del portal; solo tiene valor si el cliente tiene acceso al portal |
| `enlace` | Enlace del aviso (activación del portal, restablecer contraseña) |
| `usuario_nombre`, `mensaje` | Destinatario y texto de los mensajes del servicio técnico |

### Bloques condicionales

Para no dejar frases a medias cuando un dato no existe (por ejemplo, un presupuesto sin ticket o un cliente sin acceso al portal):

- `{{#variable}} … {{/variable}}` muestra el bloque solo si la variable tiene valor.
- `{{^variable}} … {{/variable}}` muestra el bloque solo si la variable está vacía.

```
{{#enlace_seguimiento}}Puede aceptarlo o rechazarlo aquí: {{enlace_seguimiento}}{{/enlace_seguimiento}}
{{^enlace_seguimiento}}Para aceptarlo o rechazarlo, responda a este correo o llámenos.{{/enlace_seguimiento}}
```

Los bloques pueden contener varias líneas y anidarse si usan variables distintas.
