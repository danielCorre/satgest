# SATGest · Integraciones externas

SATGest funciona con el plan gratuito de Firebase (Spark), sin servidor propio. Eso determina cómo se comunica con el exterior:

| Comunicación | Cómo se hace | Configuración |
|---|---|---|
| Correos de cuentas del personal: restablecer la contraseña | Los envía **Firebase Authentication** automáticamente | Plantilla en la consola de Firebase (abajo) |
| Avisos a clientes (equipo recibido, presupuesto, listo para recoger…) | La aplicación redacta el mensaje con la plantilla y lo deja en **Comunicaciones**; el personal lo envía con un clic desde su correo | Plantillas en **Configuración → Notificaciones** |
| Avisos internos al personal | Campana de notificaciones dentro de la aplicación, en tiempo real | Ninguna |

No hay credenciales en el repositorio ni en la web publicada. La configuración de Firebase que contiene `apps/web/src/firebase-config.ts` es pública por diseño: la seguridad la dan las reglas de Firestore.

**Configuración → Integraciones** (Administrador) muestra el proyecto de Firebase conectado, el estado de las tareas automáticas y un botón para ejecutarlas al momento.

## 1. Correos de Firebase Authentication

Firebase envía, desde su propio servidor de correo y sin coste, el **restablecimiento de contraseña** del personal: desde «¿Ha olvidado su contraseña?» en el inicio de sesión, o con el botón «Enviar correo para restablecer» en Administración → Usuarios. Las cuentas nuevas se crean con una contraseña inicial que la persona cambia en su primer acceso.

Usa la plantilla **Restablecimiento de contraseña**. Para adaptarla, en la consola de Firebase → **Authentication → Plantillas**:

1. Cambie el idioma de la plantilla a **español** (icono del lápiz → idioma).
2. Escriba el nombre del remitente (el de la entidad) y, si quiere, el asunto y el texto. Puede usar `%APP_NAME%`, `%EMAIL%` y `%LINK%`.
3. Recomendado: **Personalizar URL de acción** → `https://<usuario>.github.io/satgest/accion`. El enlace abrirá la página de SATGest para elegir la contraseña, con la política de la aplicación (10 caracteres, letras y números) y el acceso directo al inicio de sesión.

El remitente es `noreply@<proyecto>.firebaseapp.com`. Firebase permite usar un dominio propio en **Plantillas → Personalizar dominio**, verificándolo con registros DNS.

Firebase limita los correos que envía al día en el plan gratuito; para el volumen de un servicio técnico no suele ser un problema. Si alguien no recibe el correo, que revise la carpeta de correo no deseado.

## 2. Avisos a clientes por correo electrónico

El plan gratuito de Firebase no permite enviar correos desde el servidor sin intervención. Por eso SATGest los prepara y el personal los envía:

1. Cuando ocurre algo que debe comunicarse (equipo registrado, presupuesto enviado, reparación terminada…), la aplicación redacta el aviso con la plantilla del evento y lo deja **pendiente de enviar** en **Gestión → Comunicaciones**. Solo se prepara si el cliente tiene correo en su ficha y los avisos por correo están activados en **Configuración → Notificaciones**.
2. Al abrir un aviso:
   - **Enviar por correo** abre el programa de correo del equipo con el destinatario, el asunto y el texto ya escritos;
   - **Copiar texto** copia el mensaje para pegarlo donde haga falta.
3. Tras enviarlo, pulse **Marcar como enviado**. Si no procede, **Descartar**. Ambos estados se pueden deshacer con **Volver a pendiente**.

| Estado | Significado |
|---|---|
| Pendiente de enviar | Redactado, falta enviarlo |
| Enviado | Alguien del personal lo envió y lo marcó (queda su nombre y la fecha) |
| Descartado | No se va a enviar |

Las respuestas de los clientes (por ejemplo, si aceptan un presupuesto) llegan al correo del servicio técnico; el personal las registra en la aplicación con **Aceptado** o **Rechazado**, indicando el canal y la persona.

Si en el futuro se pasa al plan de pago Blaze, el envío podría automatizarse con Cloud Functions y la extensión «Trigger Email» de Firebase leyendo la colección `outbox`. La aplicación no depende de ello.

## 3. Plantillas de mensajes

En **Configuración → Notificaciones** hay una plantilla de correo por evento. Cada una se puede activar o desactivar, editar y restaurar a su texto original (botón **«Restaurar texto original»**).

Eventos: equipo registrado, ticket abierto, diagnóstico completado, presupuesto enviado y aprobado, reparación retrasada, reparación terminada, equipo listo para recoger y equipo entregado.

### Variables

Escriba `{{variable}}` para insertar un dato; el editor tiene botones para insertarlas. Una variable sin valor en ese aviso queda vacía.

| Variable | Contenido |
|---|---|
| `empresa_nombre`, `empresa_telefono`, `empresa_email`, `empresa_direccion` | Datos de la entidad |
| `cliente_nombre` | Nombre del cliente |
| `ticket_numero`, `ticket_estado`, `ticket_problema` | Número, estado y avería del ticket |
| `fecha_entrada`, `fecha_estimada` | Fecha de recepción y fecha estimada |
| `equipo`, `equipo_serie` | Marca y modelo, número de serie |
| `diagnostico`, `observaciones` | Diagnóstico y observaciones para el cliente |
| `presupuesto_numero`, `presupuesto_total`, `presupuesto_validez` | Datos del presupuesto (importes sin impuestos) |

### Bloques condicionales

Para no dejar frases a medias cuando un dato no existe (por ejemplo, un aviso sin fecha estimada):

- `{{#variable}} … {{/variable}}` muestra el bloque solo si la variable tiene valor.
- `{{^variable}} … {{/variable}}` muestra el bloque solo si la variable está vacía.

```
{{#fecha_estimada}}Fecha prevista: {{fecha_estimada}}.{{/fecha_estimada}}
{{^fecha_estimada}}Le avisaremos en cuanto sepamos la fecha prevista.{{/fecha_estimada}}
```

Los bloques pueden contener varias líneas y anidarse si usan variables distintas.
