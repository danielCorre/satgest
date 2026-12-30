# SATGest · Seguridad y protección de datos (RGPD)

Este documento resume las medidas técnicas que incorpora la aplicación. No sustituye las obligaciones de la empresa como responsable del tratamiento:

- registro de actividades;
- información a los clientes;
- contratos de encargado con los proveedores (alojamiento de la API y de la base de datos, almacenamiento de archivos, correo, WhatsApp);
- gestión de brechas de seguridad.

## Acceso y sesiones

**Contraseñas**

- Mínimo 10 caracteres, con letras y números.
- Se guardan con **Argon2id** (19 MiB de memoria, 2 iteraciones), nunca en claro.
- El administrador inicial y los usuarios creados por un administrador deben **cambiar la contraseña en el primer acceso**. Hasta entonces, el servidor rechaza cualquier modificación de datos.

**Bloqueo por intentos**

- 5 intentos fallidos bloquean la cuenta 15 minutos.
- Además, cada IP tiene un límite de 20 intentos fallidos cada 15 minutos.
- Los intentos fallidos quedan en la auditoría, incluidos los de usuarios inexistentes.

**Sesiones**

- Se guardan en la base de datos. El navegador solo recibe un identificador aleatorio en una cookie `HttpOnly` y `SameSite=Lax`, que JavaScript no puede leer.
- La cookie es `Secure` cuando `APP_URL` usa HTTPS.
- En la base de datos solo se guarda la huella SHA-256 del identificador.
- Caducan por inactividad (`SESSION_IDLE_MINUTES`, 120 por defecto) y por duración máxima (`SESSION_ABSOLUTE_HOURS`, 12 por defecto).
- Cada usuario puede ver y cerrar sus sesiones abiertas desde su perfil.
- Al cambiar la contraseña se cierran las demás sesiones.

**Web publicada en otro dominio (GitHub Pages)**

Los navegadores bloquean las cookies entre dominios distintos, así que en este modo:

- el identificador de sesión se guarda en el almacenamiento local del navegador y viaja en la cabecera `Authorization`;
- sigue caducando en el servidor por inactividad y por duración máxima, y **Cerrar sesión** lo invalida;
- la API solo responde a navegadores que llegan desde el origen de `APP_URL` (CORS);
- la web lleva una política de seguridad de contenidos que solo permite ejecutar sus propios scripts y conectar con la API, para que un script ajeno no pueda leer la sesión;
- en ordenadores compartidos hay que cerrar sesión al terminar.

GitHub Pages solo aloja la interfaz (código público sin datos). Los datos personales están únicamente en la API, la base de datos y el almacenamiento de archivos.

**Otras protecciones**

- **CSRF**: con cookie, toda petición que modifica datos exige la cabecera `X-CSRF-Token`, ligada a la sesión. Con la sesión en `Authorization` no hace falta, porque el navegador no la envía por su cuenta.
- **Enlaces de un solo uso** (activación del portal, recuperación de contraseña): caducan y se invalidan al usarse. La recuperación no revela si un correo está registrado.
- **Cabeceras de seguridad** (Helmet):
  - CSP restrictiva (solo recursos propios, sin scripts en línea);
  - `X-Content-Type-Options`, `Referrer-Policy` y protección frente a *clickjacking*;
  - HSTS con HTTPS.

## Control de acceso por roles

| Rol | Acceso |
|---|---|
| Administrador | Todo, incluidos usuarios, configuración, auditoría y copias de seguridad |
| Recepción | Clientes, equipos, tickets (alta, entrega y cancelación), enlaces de entrada web, presupuestos y comunicaciones; no accede a informes ni administración |
| Técnico | Panel de taller con sus tickets asignados; ficha técnica, tiempos, materiales y pruebas; enlaces de entrada web; no accede a informes ni administración |
| Responsable técnico | Lo del técnico sobre todos los tickets, más asignación, control de calidad, envío de presupuestos e informes |
| Cliente | Solo el portal, y solo con los datos de su propia empresa o persona |

- Los permisos se comprueban **en el servidor** en cada petición. La interfaz oculta lo que el rol no puede usar, pero no es la barrera de seguridad.
- La matriz completa está en [ARQUITECTURA.md](ARQUITECTURA.md#4-roles-y-permisos-rbac).
- Un registro que el usuario no puede ver responde «no encontrado», sin confirmar que existe.

## Códigos de acceso a los equipos (datos especialmente sensibles)

El PIN, la contraseña o el patrón de desbloqueo que deja el cliente:

- **Se cifran** con AES-256-GCM (cifrado autenticado), con una clave que solo está en el servidor (`DATA_ENCRYPTION_KEY`). En la base de datos y en las copias de seguridad solo hay texto cifrado.
- **Los consultan solo**:
  - Recepción, el responsable técnico y el administrador;
  - el técnico, únicamente en los tickets que tiene asignados.

  El código nunca aparece en listados, PDFs, correos, el portal ni los registros del servidor. Se muestra solo al pulsar «Ver código», con `Cache-Control: no-store`.
- **Cada consulta queda registrada**: en la auditoría (usuario, fecha, IP) y en el historial del ticket.
- **Se eliminan automáticamente** cuando el equipo se entrega o se cancela y pasa el plazo de «Conservar códigos de acceso tras entrega» (Configuración → Taller y documentos; 7 días por defecto, 0 para borrarlos al entregar). El técnico o recepción también pueden borrarlo en cuanto deja de ser necesario. El historial deja constancia del borrado.

## Archivos (fotos, firmas, documentos)

- Se guardan en almacenamiento **privado**: en disco fuera de la carpeta pública, o en un bucket S3 privado. Solo se sirven a través de la API, tras comprobar que el usuario puede ver el ticket o equipo al que pertenecen.
- Se aceptan JPG, PNG, WEBP y PDF, de hasta 15 MB. El tipo real se detecta por el contenido.
- Las fotos se reprocesan: se corrige la orientación, se limita el tamaño y **se eliminan los metadatos EXIF**, incluida la geolocalización.
- Las fotos solo son visibles en el portal si el personal las marca como públicas.

## Auditoría

Se registran con usuario, fecha, IP y navegador:

- los accesos;
- las altas, cambios (con valores anteriores y nuevos) y bajas;
- los cambios de estado;
- las consultas de códigos de acceso;
- las solicitudes recibidas por la entrada web y la gestión de sus enlaces;
- las anonimizaciones;
- las copias de seguridad;
- los cambios de configuración.

Se consulta en Administración → Auditoría y copias, con filtros y exportación a Excel o CSV.

## Derechos de los interesados

| Derecho | Cómo se ejerce |
|---|---|
| Información | El texto «Información básica de protección de datos» (Configuración → Taller y documentos) aparece en el resguardo, al activar el portal y en el formulario de entrada web, donde aceptarlo es obligatorio. En el alta del cliente se registra la fecha de aceptación de la política de privacidad y, por separado, el consentimiento para comunicaciones comerciales |
| Acceso y portabilidad | En la ficha del cliente, «Exportar datos» descarga en JSON todos sus datos: ficha, equipos, tickets (historial de estados, actuaciones públicas, informe técnico, materiales y mensajes), presupuestos y comunicaciones enviadas |
| Rectificación | Edición de la ficha del cliente (auditada) |
| Supresión | Si el cliente no tiene historial, se puede eliminar. Si lo tiene, se **anonimiza** (ver abajo) |
| Oposición a comunicaciones | Canal preferido «Ninguno» y consentimiento comercial desactivado en la ficha |

**Anonimización** (ficha del cliente → «Anonimizar cliente»; requiere que no tenga reparaciones abiertas). Es irreversible:

- borra nombre, NIF, contacto, dirección y notas, y desactiva el cliente;
- elimina sus usuarios del portal y los mensajes que escribió;
- borra los códigos de acceso y los datos de quien recogió el equipo;
- borra las **firmas** de recepción y entrega y los **documentos** adjuntos, también del almacenamiento;
- vacía el texto de las comunicaciones enviadas;
- desactiva el seguimiento público de sus tickets.

Se conservan el historial técnico y las fotos técnicas de los equipos, ya sin vínculo con la persona. La operación queda en la auditoría.

## Conservación de datos

| Dato | Plazo en la aplicación |
|---|---|
| Códigos de acceso | Hasta el plazo configurado tras la entrega o cancelación |
| Sesiones y enlaces de un solo uso | Se purgan 30 días después de caducar |
| Copias de seguridad automáticas | El número configurado; las más antiguas se borran solas |
| Clientes, tickets y presupuestos | Hasta que se anonimizan o eliminan |

La empresa debe fijar su política de conservación (por ejemplo, anonimizar clientes sin actividad tras el plazo de garantía y de responsabilidades) y aplicarla periódicamente.

## Copias de seguridad

- Contienen datos personales y **no van cifradas** (los códigos de acceso sí, dentro de la copia). Guárdelas en destinos cifrados y con acceso restringido. Consulte [OPERACION.md](OPERACION.md#copias-de-seguridad).
- Tras una anonimización, las copias anteriores aún contienen los datos originales hasta que se borran por antigüedad. Téngalo en cuenta en la política de conservación de copias.

## Despliegue seguro: lista de comprobación

- [ ] Publicar con HTTPS (`APP_URL=https://…`) tras un proxy inverso, con `TRUST_PROXY=1` y el puerto de la aplicación no expuesto directamente. En Render o Railway, el HTTPS lo pone la plataforma.
- [ ] Desactivar o poner caducidad a los enlaces de entrada web que ya no se usen, y cambiar la dirección de uno si se ha difundido donde no debía.
- [ ] `DATA_ENCRYPTION_KEY` y `POSTGRES_PASSWORD` largas y aleatorias, guardadas fuera del servidor. El archivo `.env` debe ser legible solo por el administrador del sistema.
- [ ] Cambiar la contraseña inicial del administrador y crear un usuario por persona, sin cuentas compartidas.
- [ ] Copias automáticas activadas y copiadas fuera del servidor; probar una restauración.
- [ ] Actualizar el sistema operativo, Docker y SATGest regularmente.
- [ ] Revisar la auditoría periódicamente, sobre todo las consultas de códigos de acceso y los accesos fallidos.
- [ ] Completar en Configuración los textos legales: información RGPD y condiciones del resguardo, del presupuesto y de la entrega.
