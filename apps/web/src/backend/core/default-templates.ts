/** Plantillas de los avisos por correo electrónico que se instalan por defecto (editables en Configuración). */
import type { NotificationEvent } from './types';

export type Tpl = { subject?: string; body: string };
/** El correo de restablecer contraseña lo envía Firebase Authentication. */
export type TemplateEvent = Exclude<NotificationEvent, 'RESTABLECER_CONTRASENA'>;
export const DEFAULT_TEMPLATES: Record<TemplateEvent, { EMAIL: Tpl }> = {
  EQUIPO_REGISTRADO: {
    EMAIL: {
      subject: 'Equipo registrado en el servicio técnico',
      body: 'Hola {{cliente_nombre}},\n\nHemos registrado su equipo {{equipo}}{{#equipo_serie}} (nº de serie {{equipo_serie}}){{/equipo_serie}} en el servicio técnico.\n\nUn saludo,\n{{empresa_nombre}}',
    },
  },
  TICKET_ABIERTO: {
    EMAIL: {
      subject: 'Hemos recibido su equipo · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos registrado la reparación {{ticket_numero}} de su equipo {{equipo}} con fecha {{fecha_entrada}}.\n\nAvería indicada: {{ticket_problema}}\nFecha estimada: {{fecha_estimada}}\n\nLe avisaremos por correo de cada novedad.{{#portal_url}} También puede seguir la reparación en el portal de clientes: {{portal_url}}{{/portal_url}}\n\n{{empresa_nombre}}',
    },
  },
  DIAGNOSTICO_COMPLETADO: {
    EMAIL: {
      subject: 'Diagnóstico completado · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos completado el diagnóstico de su equipo {{equipo}} (reparación {{ticket_numero}}).\n\nDiagnóstico: {{diagnostico}}\n\nLe informaremos de los siguientes pasos.\n\n{{empresa_nombre}}',
    },
  },
  PRESUPUESTO_ENVIADO: {
    EMAIL: {
      subject: 'Presupuesto {{presupuesto_numero}}{{#ticket_numero}} · {{ticket_numero}}{{/ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nLe enviamos el presupuesto {{presupuesto_numero}} por importe de {{presupuesto_total}}{{#equipo}} para la reparación de su equipo {{equipo}}{{/equipo}}.\n\nEs válido hasta el {{presupuesto_validez}}. {{#portal_url}}Puede consultarlo y aceptarlo o rechazarlo en el portal de clientes: {{portal_url}}{{/portal_url}}{{^portal_url}}Para aceptarlo o rechazarlo, responda a este correo.{{/portal_url}}\n\n{{empresa_nombre}}',
    },
  },
  PRESUPUESTO_APROBADO: {
    EMAIL: {
      subject: 'Presupuesto {{presupuesto_numero}} aceptado{{#ticket_numero}} · {{ticket_numero}}{{/ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos registrado la aceptación del presupuesto {{presupuesto_numero}}.{{#ticket_numero}} Iniciamos la reparación de su equipo {{equipo}}.\n\nFecha estimada: {{fecha_estimada}}{{/ticket_numero}}{{^ticket_numero}} Nos pondremos en contacto con usted para realizar el trabajo.{{/ticket_numero}}\n\n{{empresa_nombre}}',
    },
  },
  REPARACION_RETRASADA: {
    EMAIL: {
      subject: 'Actualización de plazo · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nLa reparación de su equipo {{equipo}} ({{ticket_numero}}) va a necesitar más tiempo del previsto.\n\nNueva fecha estimada: {{fecha_estimada}}\n{{observaciones}}\n\nDisculpe las molestias.\n\n{{empresa_nombre}}',
    },
  },
  REPARACION_TERMINADA: {
    EMAIL: {
      subject: 'Reparación finalizada · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nHemos finalizado la reparación de su equipo {{equipo}} ({{ticket_numero}}). Estamos haciendo las últimas comprobaciones y le avisaremos cuando esté listo para recoger.\n\n{{empresa_nombre}}',
    },
  },
  LISTO_PARA_RECOGER: {
    EMAIL: {
      subject: 'Su equipo está listo para recoger · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nSu equipo {{equipo}} ({{ticket_numero}}) ya está listo. Puede pasar a recogerlo por el servicio técnico.\n\n{{empresa_nombre}}',
    },
  },
  EQUIPO_ENTREGADO: {
    EMAIL: {
      subject: 'Equipo entregado · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nLe confirmamos la entrega de su equipo {{equipo}} ({{ticket_numero}}).\n\nSi tiene cualquier incidencia con la reparación, responda a este correo.\n\n{{empresa_nombre}}',
    },
  },
  MENSAJE_SAT: {
    EMAIL: {
      subject: 'Mensaje del servicio técnico · {{ticket_numero}}',
      body: 'Hola {{cliente_nombre}},\n\nTiene un nuevo mensaje del servicio técnico sobre la reparación {{ticket_numero}}:\n\n{{mensaje}}\n\n{{#portal_url}}Puede responder desde el portal de clientes: {{portal_url}}{{/portal_url}}{{^portal_url}}Puede responder a este correo.{{/portal_url}}\n\n{{empresa_nombre}}',
    },
  },
};
