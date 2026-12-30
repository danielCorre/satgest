# SATGest · Seguridad y protección de datos (RGPD)

Este documento resume las medidas técnicas que incorpora la aplicación. No sustituye las obligaciones de la entidad como responsable del tratamiento:

- registro de actividades;
- información a los clientes;
- contrato de encargado del tratamiento con Google (Firebase) y, si procede, con GitHub;
- gestión de brechas de seguridad.

## Dónde están los datos

| Componente | Qué contiene |
|---|---|
| GitHub Pages | Solo la interfaz (código público, sin datos ni credenciales) |
| Firebase Authentication | Cuentas: correo, nombre y contraseña (guardada por Google con un algoritmo de derivación de claves, nunca en claro) |
| Cloud Firestore | Todos los datos de la aplicación, en la ubicación elegida al crear la base (recomendado: Europa) |
| Navegador de cada persona | La sesión de Firebase y los datos que esté consultando, en memoria (la caché de Firestore no se guarda en el disco) |

Google actúa como encargado del tratamiento. Acepte las condiciones de tratamiento de datos de Firebase en la consola (**Configuración del proyecto → Privacidad / Condiciones de tratamiento de datos**) e inclúyalo en el registro de actividades.

## Acceso y sesiones

**Contraseñas**

- La aplicación exige un mínimo de 10 caracteres, con letras y números.
- Las guarda Firebase Authentication; ni la aplicación ni la base de datos las conocen.
- Las cuentas que crea un administrador deben **cambiar la contraseña en el primer acceso**.
- Recomendado: en la consola de Firebase, **Authentication → Configuración → Política de contraseñas**, exija la misma longitud mínima para que también se aplique en las páginas propias de Firebase.

**Intentos de acceso**

- Firebase bloquea temporalmente las cuentas y direcciones que acumulan intentos fallidos («Demasiados intentos»).
- El mensaje de error no distingue entre usuario inexistente y contraseña incorrecta, y la recuperación de contraseña no revela si un correo está registrado.
- Recomendado: mantenga activada la **protección contra la enumeración de correos electrónicos** (Authentication → Configuración → Acciones de usuario).

**Sesiones**

- Se cierran solas tras **2 horas sin actividad** y, en todo caso, a las **12 horas** de iniciarse. La pantalla de acceso indica el motivo.
- Cada persona puede **cerrar su sesión en todos los dispositivos** desde su perfil, y el administrador puede cerrar las de cualquier usuario (Administración → Usuarios). Las reglas de Firestore rechazan desde ese momento las sesiones anteriores, y las pantallas abiertas vuelven al inicio de sesión.
- Desactivar un usuario o cambiar su rol cierra su sesión al momento.
- En ordenadores compartidos hay que cerrar sesión al terminar.

**Otras protecciones**

- La web lleva una **política de seguridad de contenidos** (CSP) que solo permite ejecutar sus propios scripts y conectar con Firebase, para que un script ajeno no pueda leer la sesión ni enviar datos a otro sitio.
- Los enlaces de los correos de Firebase (elegir o restablecer contraseña) son de un solo uso y caducan.
- Los formularios públicos (entrada web, seguimiento) tienen campo trampa contra robots y límites de tamaño validados por las reglas.

## Control de acceso por roles

| Rol | Acceso |
|---|---|
| Administrador | Todo, incluidos usuarios, configuración, auditoría y copias de seguridad |
| Recepción | Clientes, equipos, tickets (alta, entrega y cancelación), enlaces de entrada web, presupuestos y comunicaciones; no accede a informes ni administración |
| Técnico | Panel de taller con sus tickets asignados o sin asignar; ficha técnica, tiempos, materiales y pruebas; enlaces de entrada web; no accede a informes ni administración |
| Responsable técnico | Lo del técnico sobre todos los tickets, más asignación, control de calidad, envío de presupuestos e informes |
| Cliente | Solo el portal, y solo con los datos de su propia empresa o persona |

- La interfaz oculta lo que el rol no puede usar, pero **la barrera de seguridad son las reglas de Firestore** ([`firestore.rules`](../firestore.rules)): se evalúan en los servidores de Google en cada lectura y escritura, y no se pueden saltar modificando la web.
- Los clientes y visitantes nunca leen fichas internas: solo proyecciones con los datos que les corresponden (seguimiento, portal).
- La matriz completa y lo que comprueban las reglas está en [ARQUITECTURA.md](ARQUITECTURA.md#4-roles-y-permisos).
- Las pruebas automáticas comprueban con los emuladores que las reglas rechazan los accesos indebidos (por ejemplo, que un técnico lea el código de acceso de un ticket ajeno o se salte el control de calidad).

## Códigos de acceso a los equipos (datos especialmente sensibles)

El PIN, la contraseña o el patrón de desbloqueo que deja el cliente:

- **Se guardan aparte** (colección `secrets`), nunca dentro del ticket, de los listados, PDF, mensajes, el portal ni las copias de seguridad.
- **Solo los pueden leer**, según las reglas de Firestore:
  - recepción, el responsable técnico y el administrador;
  - el técnico, únicamente en los tickets que tiene asignados.

  Nadie puede listar la colección: solo leer el código de un ticket concreto. Se muestra al pulsar «Ver código».
- **Cada consulta desde la aplicación queda registrada** en la auditoría (usuario y fecha) y en el historial del ticket.
- **Se eliminan automáticamente** cuando el equipo se entrega o se cancela y pasa el plazo de «Conservar códigos de acceso tras entrega» (Configuración → Taller y documentos; 7 días por defecto, 0 para borrarlos al entregar). El técnico o recepción también pueden borrarlo en cuanto deja de ser necesario. El historial deja constancia del borrado.
- **Cifrado**: Google cifra todos los datos de Firestore en reposo y en tránsito. Con el plan gratuito no hay un servidor propio que guarde una clave adicional, así que la protección específica de estos códigos es el acceso restringido por reglas, la separación del resto de datos y el borrado automático.

## Archivos (fotos, firmas, documentos)

- Se guardan en Firestore, troceados, con las mismas reglas que el ticket o equipo al que pertenecen. El cliente solo ve en el portal las fotos que el personal marca como visibles.
- Se aceptan JPG, PNG, WEBP y PDF, de hasta 5 MB. El tipo real se detecta por el contenido, no por la extensión.
- Las fotos se reducen y se vuelven a codificar en el navegador antes de subirlas: se corrige la orientación y **se eliminan los metadatos EXIF**, incluida la geolocalización.

## Auditoría

Se registran, con usuario, fecha y navegador:

- los inicios de sesión;
- las altas, cambios (con valores anteriores y nuevos) y bajas;
- los cambios de estado;
- las consultas de códigos de acceso;
- las solicitudes recibidas por la entrada web y la gestión de sus enlaces;
- las anonimizaciones;
- las copias de seguridad;
- los cambios de configuración.

Las reglas solo permiten **añadir** registros, con la hora del servidor y el usuario real de la sesión: nadie, ni el administrador, puede modificarlos ni borrarlos desde la aplicación. Se consulta en Administración → Auditoría y copias, con filtros y exportación a Excel o CSV.

Sin servidor propio no se registra la dirección IP.

## Derechos de los interesados

| Derecho | Cómo se ejerce |
|---|---|
| Información | El texto «Información básica de protección de datos» (Configuración → Taller y documentos) aparece en el resguardo, en el formulario de entrada web (donde aceptarlo es obligatorio) y en el primer acceso al portal, que también exige aceptarlo. En el alta del cliente se registra la fecha de aceptación de la política de privacidad y, por separado, el consentimiento para comunicaciones comerciales |
| Acceso y portabilidad | En la ficha del cliente, «Exportar datos» descarga en JSON todos sus datos: ficha, equipos, tickets (historial de estados, actuaciones públicas, informe técnico, materiales y mensajes), presupuestos y comunicaciones |
| Rectificación | Edición de la ficha del cliente (auditada) |
| Supresión | Si el cliente no tiene historial, se puede eliminar. Si lo tiene, se **anonimiza** (ver abajo) |
| Oposición a comunicaciones | Canal preferido «Ninguno» y consentimiento comercial desactivado en la ficha; el cliente también puede cambiarlo desde el portal |

**Anonimización** (ficha del cliente → «Anonimizar cliente»; requiere que no tenga reparaciones abiertas). Es irreversible:

- borra nombre, NIF, contacto, dirección y notas, y desactiva el cliente;
- desactiva sus usuarios del portal y borra su nombre y correo del perfil;
- borra los mensajes que escribió, los códigos de acceso y los datos de quien recogió el equipo;
- borra las **firmas** de recepción y entrega y los **documentos** adjuntos;
- vacía el texto de las comunicaciones;
- desactiva el seguimiento público de sus tickets.

Se conservan el historial técnico y las fotos técnicas de los equipos, ya sin vínculo con la persona. La operación queda en la auditoría.

Si el cliente tenía acceso al portal, elimine también su cuenta en la consola de Firebase → **Authentication → Usuarios** (busque su correo → Eliminar cuenta). La aplicación ya la ha desactivado, pero el correo sigue en Authentication hasta que se borra allí.

## Conservación de datos

| Dato | Plazo en la aplicación |
|---|---|
| Códigos de acceso | Hasta el plazo configurado tras la entrega o cancelación |
| Solicitudes de la entrada web | Se borran los datos personales al registrarse como ticket; la referencia, a los 90 días |
| Copias de seguridad | Archivos descargados: los conserva y borra la entidad |
| Clientes, tickets y presupuestos | Hasta que se anonimizan o eliminan |

La entidad debe fijar su política de conservación (por ejemplo, anonimizar clientes sin actividad tras el plazo de garantía y de responsabilidades) y aplicarla periódicamente.

## Copias de seguridad

- Contienen datos personales y **no van cifradas** (los códigos de acceso no se incluyen). Guárdelas en destinos cifrados y con acceso restringido. Consulte [OPERACION.md](OPERACION.md#copias-de-seguridad).
- Tras una anonimización, las copias anteriores aún contienen los datos originales hasta que se borran. Téngalo en cuenta en la política de conservación de copias.
- La clave de cuenta de servicio que usa la restauración da acceso completo al proyecto: revóquela y bórrela al terminar.

## Puesta en marcha segura: lista de comprobación

- [ ] Reglas de `firestore.rules` publicadas en el proyecto (nunca el «modo de prueba» abierto).
- [ ] Instalación inicial hecha justo después de publicar la web.
- [ ] Solo el dominio de GitHub Pages (y `localhost`, si se desarrolla) en los dominios autorizados de Authentication.
- [ ] Protección contra la enumeración de correos activada y política de contraseñas configurada.
- [ ] Un usuario por persona, sin cuentas compartidas; desactivar a quien deje la entidad.
- [ ] Cuenta de Google propietaria del proyecto de Firebase con verificación en dos pasos, y al menos dos personas propietarias.
- [ ] Copias descargadas con regularidad y guardadas cifradas; probar una restauración en un proyecto de pruebas.
- [ ] Desactivar o poner caducidad a los enlaces de entrada web que ya no se usen.
- [ ] Revisar la auditoría periódicamente, sobre todo las consultas de códigos de acceso.
- [ ] Completar en Configuración los textos legales: información RGPD y condiciones del resguardo, del presupuesto y de la entrega.
