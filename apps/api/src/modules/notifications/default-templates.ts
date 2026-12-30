/** Plantillas de comunicaciones que se instalan por defecto (editables en Configuración). */
import type { NotificationEvent } from '../../generated/prisma/enums.js';

export type Tpl = { subject?: string; body: string };
export const DEFAULT_TEMPLATES: Record<NotificationEvent, { EMAIL: Tpl; WHATSAPP?: Tpl }> = {
  EQUIPO_REGISTRADO: {
    EMAIL: {
      subject: 'Equipo registrado en {{empresa_nombre}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos registrado su equipo {{equipo}} (nº de serie {{equipo_serie}}) en nuestro sistema.\n\nUn saludo,\n{{empresa_nombre}} · {{empresa_telefono}}',
    },
    WHATSAPP: { body: 'Hemos registrado su equipo {{equipo}} en {{empresa_nombre}}.' },
  },
  TICKET_ABIERTO: {
    EMAIL: {
      subject: 'Hemos recibido su equipo · Orden {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos registrado la orden de reparación {{ticket_numero}} para su equipo {{equipo}} con fecha {{fecha_entrada}}.\n\nAvería indicada: {{ticket_problema}}\nFecha estimada: {{fecha_estimada}}\n\nPuede consultar el estado en cualquier momento en:\n{{enlace_seguimiento}}\nCódigo de consulta: {{codigo_seguimiento}}\n\nGracias por confiar en {{empresa_nombre}}.\nTel. {{empresa_telefono}}',
    },
    WHATSAPP: { body: 'Hemos recibido su equipo {{equipo}}. Orden {{ticket_numero}}. Consulte el estado en {{enlace_seguimiento}}' },
  },
  SOLICITUD_RECIBIDA: {
    EMAIL: {
      subject: 'Solicitud recibida · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos recibido su solicitud de asistencia técnica para el equipo {{equipo}} y le hemos asignado el número {{ticket_numero}}.\n\nProblema indicado: {{ticket_problema}}\n\nNos pondremos en contacto con usted para indicarle los siguientes pasos. Puede consultar el estado en cualquier momento en:\n{{enlace_seguimiento}}\nCódigo de consulta: {{codigo_seguimiento}}\n\n{{empresa_nombre}}{{#empresa_telefono}} · Tel. {{empresa_telefono}}{{/empresa_telefono}}',
    },
    WHATSAPP: { body: 'Hemos recibido su solicitud {{ticket_numero}} para {{equipo}}. Puede consultar el estado en {{enlace_seguimiento}} (código {{codigo_seguimiento}}).' },
  },
  DIAGNOSTICO_COMPLETADO: {
    EMAIL: {
      subject: 'Diagnóstico completado · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos completado el diagnóstico de su equipo {{equipo}} (orden {{ticket_numero}}).\n\nDiagnóstico: {{diagnostico}}\n\nLe informaremos de los siguientes pasos. Puede consultar el detalle en:\n{{enlace_seguimiento}}\n\n{{empresa_nombre}} · {{empresa_telefono}}',
    },
    WHATSAPP: { body: 'Diagnóstico completado para la orden {{ticket_numero}}: {{diagnostico}}. Más información: {{enlace_seguimiento}}' },
  },
  PRESUPUESTO_ENVIADO: {
    EMAIL: {
      subject: 'Presupuesto {{presupuesto_numero}}{{#ticket_numero}} · Orden {{ticket_numero}}{{/ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nLe adjuntamos el presupuesto {{presupuesto_numero}} por importe de {{presupuesto_total}} (IVA incluido){{#equipo}} para la reparación de su equipo {{equipo}}{{/equipo}}.\n\nEl presupuesto es válido hasta el {{presupuesto_validez}}. {{#enlace_seguimiento}}Puede aceptarlo o rechazarlo directamente en:\n{{enlace_seguimiento}}{{/enlace_seguimiento}}{{^enlace_seguimiento}}Para aceptarlo o rechazarlo, responda a este correo o llámenos.{{/enlace_seguimiento}}\n\nQuedamos a su disposición en el {{empresa_telefono}}.\n{{empresa_nombre}}',
    },
    WHATSAPP: { body: 'Tiene un presupuesto de {{presupuesto_total}}{{#ticket_numero}} para la orden {{ticket_numero}}{{/ticket_numero}}. {{#enlace_seguimiento}}Puede aceptarlo o rechazarlo en {{enlace_seguimiento}}{{/enlace_seguimiento}}{{^enlace_seguimiento}}Responda a este mensaje para aceptarlo o rechazarlo.{{/enlace_seguimiento}}' },
  },
  PRESUPUESTO_APROBADO: {
    EMAIL: {
      subject: 'Presupuesto {{presupuesto_numero}} aceptado{{#ticket_numero}} · {{ticket_numero}}{{/ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos registrado la aceptación del presupuesto {{presupuesto_numero}}.{{#ticket_numero}} Iniciamos la reparación de su equipo {{equipo}}.\n\nFecha estimada: {{fecha_estimada}}\nSeguimiento: {{enlace_seguimiento}}{{/ticket_numero}}{{^ticket_numero}} Nos pondremos en contacto con usted para realizar el trabajo.{{/ticket_numero}}\n\n{{empresa_nombre}}',
    },
    WHATSAPP: { body: 'Presupuesto {{presupuesto_numero}} aceptado.{{#ticket_numero}} Iniciamos la reparación de la orden {{ticket_numero}}.{{/ticket_numero}}' },
  },
  REPARACION_RETRASADA: {
    EMAIL: {
      subject: 'Actualización de plazo · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nLe informamos de que la reparación de su equipo {{equipo}} (orden {{ticket_numero}}) va a necesitar más tiempo del previsto.\n\nNueva fecha estimada: {{fecha_estimada}}\n{{observaciones}}\n\nDisculpe las molestias. Puede seguir el estado en:\n{{enlace_seguimiento}}\n\n{{empresa_nombre}} · {{empresa_telefono}}',
    },
    WHATSAPP: { body: 'La reparación de la orden {{ticket_numero}} se retrasa. Nueva fecha estimada: {{fecha_estimada}}.' },
  },
  REPARACION_TERMINADA: {
    EMAIL: {
      subject: 'Reparación finalizada · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos finalizado la reparación de su equipo {{equipo}} (orden {{ticket_numero}}). Estamos realizando las últimas comprobaciones de calidad y le avisaremos cuando esté listo para recoger.\n\n{{empresa_nombre}}',
    },
    WHATSAPP: { body: 'Reparación de la orden {{ticket_numero}} finalizada. Le avisaremos cuando esté lista para recoger.' },
  },
  LISTO_PARA_RECOGER: {
    EMAIL: {
      subject: 'Su equipo está listo para recoger · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nSu equipo {{equipo}} (orden {{ticket_numero}}) ya está disponible para su recogida.\n\nDirección: {{empresa_direccion}}\nTeléfono: {{empresa_telefono}}\n\nRecuerde traer el resguardo de depósito o su documento de identidad.\n\n{{empresa_nombre}}',
    },
    WHATSAPP: { body: 'Su equipo {{equipo}} (orden {{ticket_numero}}) está listo para recoger en {{empresa_direccion}}.' },
  },
  EQUIPO_ENTREGADO: {
    EMAIL: {
      subject: 'Equipo entregado · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nLe confirmamos la entrega de su equipo {{equipo}} (orden {{ticket_numero}}). Gracias por confiar en {{empresa_nombre}}.\n\nSi tiene cualquier incidencia relacionada con la reparación, contacte con nosotros en el {{empresa_telefono}}.',
    },
  },
  MENSAJE_SAT: {
    EMAIL: {
      subject: 'Nuevo mensaje sobre su reparación · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nTiene un nuevo mensaje del servicio técnico sobre la orden {{ticket_numero}}:\n\n{{mensaje}}\n\nPuede responder desde:\n{{enlace_seguimiento}}\n\n{{empresa_nombre}}',
    },
    WHATSAPP: { body: 'Nuevo mensaje sobre la orden {{ticket_numero}}: {{mensaje}}' },
  },
  ACCESO_PORTAL: {
    EMAIL: {
      subject: 'Acceso al portal de clientes de {{empresa_nombre}}',
      body: 'Hola {{usuario_nombre}},\n\nSe ha creado su acceso al portal de clientes de {{empresa_nombre}}, donde podrá consultar sus reparaciones, presupuestos y equipos.\n\nPara activar su cuenta y elegir su contraseña, acceda al siguiente enlace (válido durante 7 días):\n{{enlace}}\n\nUn saludo.',
    },
  },
  RESTABLECER_CONTRASENA: {
    EMAIL: {
      subject: 'Restablecer contraseña · {{empresa_nombre}}',
      body: 'Hola {{usuario_nombre}},\n\nHemos recibido una solicitud para restablecer su contraseña. Si ha sido usted, acceda al siguiente enlace (válido durante 1 hora):\n{{enlace}}\n\nSi no ha solicitado el cambio, ignore este mensaje.',
    },
  },
};
