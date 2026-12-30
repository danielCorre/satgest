# SATGest · Integraciones externas

SATGest funciona con el plan gratuito de Firebase (Spark), sin servidor propio. Eso determina cómo se comunica con el exterior:

| Comunicación | Cómo se hace | Configuración |
|---|---|---|
| Correos de cuentas: invitación al portal y restablecer contraseña | Los envía **Firebase Authentication** automáticamente | Plantilla en la consola de Firebase (abajo) |
| Avisos a clientes (equipo recibido, presupuesto, listo para recoger…) | La aplicación redacta el mensaje con la plantilla y lo deja en **Comunicaciones**; el personal lo envía con un clic desde su correo o WhatsApp | Plantillas en **Configuración → Notificaciones** |
| Avisos internos al personal | Campana de notificaciones dentro de la aplicación, en tiempo real | Ninguna |

No hay credenciales en el repositorio ni en la web publicada. La configuración de Firebase que contiene `apps/web/src/firebase-config.ts` es pública por diseño: la seguridad la dan las reglas de Firestore.

**Configuración → Integraciones** (Administrador) muestra el proyecto de Firebase conectado, el estado de las tareas automáticas y un botón para ejecutarlas al momento.

## 1. Correos de Firebase Authentication

Firebase envía, desde su propio servidor de correo y sin coste:

- **la invitación al portal del cliente**: al pulsar «Dar acceso al portal» en la ficha del cliente, se crea la cuenta y el cliente recibe un correo para elegir su contraseña;
- **el restablecimiento de contraseña**: desde «¿Ha olvidado su contraseña?» en el inicio de sesión, o con el botón «Enviar correo para restablecer» en Administración → Usuarios.

Ambos usan la plantilla **Restablecimiento de contraseña**. Para adaptarla, en la consola de Firebase → **Authentication → Plantillas**:

1. Cambie el idioma de la plantilla a **español** (icono del lápiz → idioma).
2. Escriba el nombre del remitente (el de la entidad) y, si quiere, el asunto y el texto. Puede usar `%APP_NAME%`, `%EMAIL%` y `%LINK%`.
3. Recomendado: **Personalizar URL de acción** → `https://<usuario>.github.io/satgest/accion`. El enlace abrirá la página de SATGest para elegir la contraseña, con la política de la aplicación (10 caracteres, letras y números) y el acceso directo al inicio de sesión.

El remitente es `noreply@<proyecto>.firebaseapp.com`. Firebase permite usar un dominio propio en **Plantillas → Personalizar dominio**, verificándolo con registros DNS.

Firebase limita los correos que envía al día en el plan gratuito; para el volumen de un servicio técnico no suele ser un problema. Si algún cliente no recibe el correo, que revise la carpeta de correo no deseado.

## 2. Avisos a clientes por correo y WhatsApp

El plan gratuito de Firebase no permite enviar correos ni mensajes de WhatsApp desde el servidor sin intervención. Por eso SATGest los prepara y el personal los envía:

1. Cuando ocurre algo que debe comunicarse (equipo registrado, presupuesto enviado, reparación terminada, mensaje al cliente…), la aplicación redacta el aviso con la plantilla del evento y el **canal preferido del cliente** (correo o WhatsApp), y lo deja **pendiente de enviar** en **Gestión → Comunicaciones**.
2. Al abrir un aviso:
   - **Enviar por correo** abre el programa de correo del equipo con el destinatario, el asunto y el texto ya escritos;
   - **Enviar por WhatsApp** abre WhatsApp (web o aplicación) con el número y el texto. Los números españoles de 9 cifras se completan con el prefijo 34;
   - **Copiar texto** copia el mensaje para pegarlo donde haga falta.
3. Tras enviarlo, pulse **Marcar como enviado**. Si no procede, **Descartar**. Ambos estados se pueden deshacer con **Volver a pendiente**.

| Estado | Significado |
|---|---|
| Pendiente de enviar | Redactado, falta enviarlo |
| Enviado | Alguien del personal lo envió y lo marcó (queda su nombre y la fecha) |
| Descartado | No se va a enviar |

Si el cliente eligió «Ninguno» como canal preferido, no se prepara ningún aviso.

Si en el futuro se pasa al plan de pago Blaze, el envío podría automatizarse con Cloud Functions y la extensión «Trigger Email» de Firebase leyendo la colección `outbox`. La aplicación no depende de ello.

## 3. Plantillas de mensajes

En **Configuración → Notificaciones** hay una plantilla por evento y canal (correo y WhatsApp). Cada una se puede activar o desactivar, editar y restaurar a su texto original (botón **«Restaurar texto original»**).

Eventos: equipo registrado, ticket abierto, solicitud recibida (formulario web), diagnóstico completado, presupuesto enviado y aprobado, reparación retrasada, reparación terminada, equipo listo para recoger, equipo entregado y mensaje del servicio técnico.

### Variables

Escriba `{{variable}}` para insertar un dato; el editor tiene botones para insertarlas. Una variable sin valor en ese aviso queda vacía.

| Variable | Contenido |
|---|---|
| `empresa_nombre`, `empresa_telefono`, `empresa_email`, `empresa_direccion` | Datos de la entidad |
| `cliente_nombre` | Nombre del cliente (persona de contacto si es empresa) |
| `ticket_numero`, `ticket_estado`, `ticket_problema` | Número, estado y avería del ticket |
| `fecha_entrada`, `fecha_estimada` | Fecha de recepción y fecha estimada |
| `codigo_seguimiento`, `enlace_seguimiento` | Código y enlace de consulta pública |
| `equipo`, `equipo_serie` | Marca y modelo, número de serie |
| `diagnostico`, `observaciones` | Diagnóstico y observaciones públicas |
| `presupuesto_numero`, `presupuesto_total`, `presupuesto_validez` | Datos del presupuesto |
| `portal_url` | Dirección del portal; solo tiene valor si el cliente tiene acceso al portal |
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
