# SATGest · Guía de operación

Funcionamiento diario de la versión GitHub Pages + Firebase: tareas automáticas, comunicaciones, copias de seguridad y restauración, actualizaciones y límites del plan gratuito. La instalación está en [DESPLIEGUE.md](DESPLIEGUE.md).

## Qué depende de tener la aplicación abierta

Sin servidor propio, algunas tareas las hace la aplicación de una persona de **recepción**, **responsable técnico** o **administración** que tenga SATGest abierto en su navegador (basta una pestaña, aunque esté en segundo plano):

| Tarea | Cuándo se hace |
|---|---|
| Caducar los presupuestos vencidos | Al abrir la aplicación y después cada 3 horas como máximo |
| Avisar de reparaciones que superan la fecha estimada | Igual |
| Borrar los códigos de acceso cuando vence el plazo de conservación | Igual |
| Registrar lo que envían los clientes desde el portal (mensajes, aprobación o rechazo de presupuestos, primera consulta de un presupuesto) | Al momento, mientras haya una sesión abierta |
| Preparar la vista del portal de las reparaciones registradas antes de activar el portal | Una sola vez, la primera vez que se abre la aplicación tras actualizar |

Si nadie de esos roles abre la aplicación (por ejemplo, un fin de semana), las tareas se hacen en cuanto alguien entra. Mientras tanto, el cliente ve su mensaje o su respuesta como «enviada» y el personal la recibe al entrar. Las reparaciones las sigue registrando solo el personal.

Las tareas periódicas también se pueden lanzar en **Configuración → Integraciones → Tareas automáticas → Ejecutar ahora**, que muestra la última ejecución y su resultado. Aunque varias personas tengan la aplicación abierta, un bloqueo en Firestore impide que se ejecuten dos veces a la vez.

## Comunicaciones a clientes

Los avisos se preparan solos y quedan **pendientes de enviar** en **Gestión → Comunicaciones** (ver [INTEGRACIONES.md](INTEGRACIONES.md#2-avisos-a-clientes-por-correo-electrónico)). Revíselo a diario: abra cada aviso, pulse **Enviar por correo**, envíelo y márquelo como enviado. Si el cliente responde a un presupuesto fuera del portal, regístrelo en el presupuesto con **Aceptado** o **Rechazado**.

## Portal de clientes

- **Dar acceso**: ficha del cliente → **Acceso al portal** → «Dar acceso al portal». El cliente recibe un correo para elegir su contraseña; mientras no lo use, figura como «Pendiente de activar». Si el enlace caduca, «Reenviar invitación».
- **Mensajes**: cuando un cliente escribe, el ticket muestra un globo con el número de mensajes sin leer en la lista de reparaciones, y el técnico asignado y recepción reciben un aviso en la campana. Se responde en la pestaña **Mensajes con el cliente** del ticket.
- **Qué ve el cliente**: estado e historial, observaciones para el cliente, informe técnico, presupuestos enviados y sus equipos. Las notas del historial y las fotos solo si se marcan como «Visible para el cliente».
- **Quitar el acceso**: «Desactivar» en la misma pestaña; su sesión se cierra al momento.

## Copias de seguridad

**Administración → Auditoría y copias → Copias de seguridad → Descargar copia ahora** genera en el navegador un archivo `satgest-copia-AAAAMMDD-HHMMSS.json` con todos los datos: configuración, usuarios, clientes, equipos, tickets con su historial, presupuestos, comunicaciones y auditoría.

- Con **«Incluir fotos, firmas y documentos»** marcado, la copia también contiene los archivos (puede ocupar bastante más).
- **Los códigos de acceso a los equipos no se incluyen nunca**: son temporales y especialmente sensibles.
- Cada copia queda anotada en la lista (fecha, persona, documentos, tamaño) y en la auditoría. El archivo no se guarda en Firebase: se descarga en el equipo de quien la genera.

Recomendaciones:

- Haga una copia al menos una vez por semana y antes de cambios importantes.
- Guárdela en un lugar cifrado y con acceso restringido (contiene datos personales), y una segunda copia fuera de la oficina.
- Borre las copias antiguas según la política de conservación (ver [SEGURIDAD_RGPD.md](SEGURIDAD_RGPD.md#copias-de-seguridad)).

La exportación gestionada de Firestore (`gcloud firestore export`) requiere el plan de pago Blaze; con el plan Spark, la copia de la aplicación es la vía prevista.

## Restaurar una copia

La restauración se hace desde un ordenador con Node.js 22 o superior y una copia del repositorio, con el script `scripts/restaurar-copia.mjs`. Usa una **clave de cuenta de servicio**, que da acceso completo al proyecto sin pasar por las reglas de seguridad: trátela como una contraseña de administración.

1. En la consola de Firebase: **Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada**. Se descarga un archivo JSON. Guárdelo fuera de la carpeta del repositorio.
2. En la carpeta del repositorio, instale las dependencias (una sola vez):

   ```bash
   npm install
   ```

3. Restaure la copia. Si el proyecto está vacío (un proyecto nuevo, sin instalación inicial):

   ```bash
   node scripts/restaurar-copia.mjs --copia satgest-copia-20270101-090000.json --clave /ruta/a/clave.json
   ```

   Si el proyecto ya tiene datos y quiere **sustituirlos** por los de la copia, añada `--vaciar` (borra antes las colecciones de la copia):

   ```bash
   node scripts/restaurar-copia.mjs --copia satgest-copia-20270101-090000.json --clave /ruta/a/clave.json --vaciar
   ```

   El script muestra el contenido de la copia y el proyecto de destino, y pide escribir el identificador del proyecto para confirmar.

4. Revoque la clave: en la consola de Google Cloud, **IAM y administración → Cuentas de servicio → firebase-adminsdk → Claves**, elimine la clave usada, y borre el archivo JSON.

Tras restaurar:

- Las contraseñas no forman parte de la copia. En el mismo proyecto, las cuentas siguen funcionando. En un proyecto nuevo, el script crea las cuentas que falten (mismo correo, sin contraseña) y cada persona entra con **«¿Ha olvidado su contraseña?»**.
- Los códigos de acceso a los equipos no se restauran: pídalos de nuevo al cliente si siguen siendo necesarios.
- Si restauró en otro proyecto, actualice `apps/web/src/firebase-config.ts`, publique las reglas y añada el dominio autorizado (pasos de [DESPLIEGUE.md](DESPLIEGUE.md)).
- Revise la auditoría y el registro de comunicaciones.

## Actualizaciones

- **Web**: cada cambio en la rama `main` que afecte a `apps/web` se publica solo en GitHub Pages (pestaña **Actions** del repositorio). Las personas con la aplicación abierta reciben la versión nueva al recargar la página.
- **Reglas de seguridad**: si cambia `firestore.rules`, publíquelas (consola de Firebase → Firestore → Reglas, o `npx firebase deploy --only firestore --project <id>`). Publique primero las reglas y después la web, para que la web nueva no haga algo que las reglas antiguas rechacen.
- **Pruebas**: el flujo **Pruebas** de GitHub Actions ejecuta las pruebas con los emuladores en cada cambio. No publique cambios con las pruebas en rojo.

## Límites del plan gratuito (Spark)

Valores de referencia de Firebase; consulte la [página de precios](https://firebase.google.com/pricing) para los actuales.

| Recurso | Límite gratuito | Uso esperado |
|---|---|---|
| Lecturas de Firestore | 50 000 al día | Los listados se leen de índices resumidos y se mantienen en memoria con actualizaciones en vivo; un taller con varias personas usa una pequeña parte |
| Escrituras de Firestore | 20 000 al día | Cada alta o cambio de un ticket son unas pocas escrituras |
| Almacenamiento de Firestore | 1 GiB | Las fotos y documentos se guardan aquí: las fotos se reducen (unos cientos de KB cada una) y cada archivo admite hasta 5 MB |
| Cuentas de Authentication | Sin límite práctico para correo y contraseña | — |

Si se supera una cuota diaria, Firestore rechaza operaciones hasta el día siguiente (hora del Pacífico) y la aplicación muestra el error. El uso se ve en la consola de Firebase → **Firestore → Uso**. Para crecer más allá, el plan Blaze cobra solo lo que exceda estas cantidades.

## Registros y supervisión

- **Auditoría** (Administración → Auditoría y copias): accesos, cambios con valores anteriores y nuevos, cambios de estado, consultas de códigos de acceso, enlaces de entrada, anonimizaciones, copias y configuración. Exportable a Excel o CSV.
- **Consola de Firebase**: uso de Firestore, usuarios de Authentication (último acceso), reglas y su historial de versiones.
- **GitHub Actions**: resultado de cada publicación y de las pruebas.
