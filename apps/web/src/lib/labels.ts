/** Etiquetas en castellano de los valores enumerados de la API y colores asociados. */
export type TicketStatus =
  | 'RECIBIDO' | 'PENDIENTE_DIAGNOSTICO' | 'EN_DIAGNOSTICO' | 'PENDIENTE_PRESUPUESTO' | 'PRESUPUESTO_ENVIADO'
  | 'PENDIENTE_APROBACION' | 'PRESUPUESTO_APROBADO' | 'PENDIENTE_REPUESTOS' | 'EN_REPARACION' | 'EN_PRUEBAS'
  | 'REPARADO' | 'PENDIENTE_RECOGIDA' | 'ENTREGADO' | 'NO_REPARABLE' | 'CANCELADO';
export type Priority = 'BAJA' | 'NORMAL' | 'ALTA' | 'CRITICA';
export type Role = 'ADMIN' | 'RECEPCION' | 'TECNICO' | 'RESPONSABLE_TECNICO' | 'CLIENTE';
export type Tone = 'gray' | 'blue' | 'navy' | 'green' | 'orange' | 'red' | 'violet' | 'teal' | 'amber';

export const TICKET_STATUS: Record<TicketStatus, string> = {
  RECIBIDO: 'Recibido',
  PENDIENTE_DIAGNOSTICO: 'Pendiente de diagnóstico',
  EN_DIAGNOSTICO: 'En diagnóstico',
  PENDIENTE_PRESUPUESTO: 'Pendiente de presupuesto',
  PRESUPUESTO_ENVIADO: 'Presupuesto enviado',
  PENDIENTE_APROBACION: 'Pendiente de aprobación',
  PRESUPUESTO_APROBADO: 'Presupuesto aprobado',
  PENDIENTE_REPUESTOS: 'Pendiente de repuestos',
  EN_REPARACION: 'En reparación',
  EN_PRUEBAS: 'En pruebas',
  REPARADO: 'Reparado',
  PENDIENTE_RECOGIDA: 'Pendiente de recogida',
  ENTREGADO: 'Entregado',
  NO_REPARABLE: 'No reparable',
  CANCELADO: 'Cancelado',
};
export const TICKET_STATUS_ORDER = Object.keys(TICKET_STATUS) as TicketStatus[];
export const TICKET_STATUS_TONE: Record<TicketStatus, Tone> = {
  RECIBIDO: 'gray',
  PENDIENTE_DIAGNOSTICO: 'orange',
  EN_DIAGNOSTICO: 'blue',
  PENDIENTE_PRESUPUESTO: 'orange',
  PRESUPUESTO_ENVIADO: 'violet',
  PENDIENTE_APROBACION: 'amber',
  PRESUPUESTO_APROBADO: 'teal',
  PENDIENTE_REPUESTOS: 'orange',
  EN_REPARACION: 'blue',
  EN_PRUEBAS: 'blue',
  REPARADO: 'green',
  PENDIENTE_RECOGIDA: 'green',
  ENTREGADO: 'navy',
  NO_REPARABLE: 'red',
  CANCELADO: 'gray',
};
export const OPEN_STATUSES = TICKET_STATUS_ORDER.filter((s) => !['ENTREGADO', 'NO_REPARABLE', 'CANCELADO'].includes(s));

export const PRIORITY: Record<Priority, string> = { BAJA: 'Baja', NORMAL: 'Normal', ALTA: 'Alta', CRITICA: 'Crítica' };
export const PRIORITY_TONE: Record<Priority, Tone> = { BAJA: 'gray', NORMAL: 'blue', ALTA: 'orange', CRITICA: 'red' };

export const INCIDENT: Record<string, string> = {
  HARDWARE: 'Avería de hardware',
  SOFTWARE: 'Software / sistema operativo',
  MANTENIMIENTO: 'Mantenimiento / limpieza',
  RECUPERACION_DATOS: 'Recuperación de datos',
  INSTALACION_CONFIGURACION: 'Instalación / configuración',
  ELECTRONICA: 'Reparación electrónica',
  REDES: 'Redes / conectividad',
  GARANTIA: 'Garantía',
  OTRO: 'Otro',
};
export const OUTCOME: Record<string, string> = {
  REPARADO: 'Reparado',
  NO_REPARABLE: 'No reparable',
  PRESUPUESTO_RECHAZADO: 'Presupuesto rechazado',
  CANCELADO: 'Cancelado',
};
export const ACCESS_CODE_TYPE: Record<string, string> = { PIN: 'PIN', CONTRASENA: 'Contraseña', PATRON: 'Patrón de desbloqueo', OTRO: 'Otro' };
export const CLIENT_TYPE: Record<string, string> = { PARTICULAR: 'Particular', EMPRESA: 'Empresa' };
export const CONTACT_CHANNEL: Record<string, string> = { EMAIL: 'Correo electrónico', WHATSAPP: 'WhatsApp', AMBOS: 'Correo y WhatsApp', NINGUNO: 'No enviar avisos' };
export const ROLE: Record<Role, string> = {
  ADMIN: 'Administrador',
  RECEPCION: 'Recepción',
  TECNICO: 'Técnico',
  RESPONSABLE_TECNICO: 'Responsable técnico',
  CLIENTE: 'Cliente',
};

export const ACTIVITY: Record<string, string> = {
  NOTA: 'Nota',
  COMENTARIO_TECNICO: 'Comentario técnico',
  DIAGNOSTICO: 'Diagnóstico',
  PRUEBA: 'Prueba',
  SOLUCION: 'Solución',
  CAMBIO_ESTADO: 'Cambio de estado',
  ASIGNACION: 'Asignación',
  FOTO: 'Fotografía',
  MATERIAL: 'Material',
  TIEMPO: 'Tiempo',
  REPUESTO: 'Repuesto',
  PRESUPUESTO: 'Presupuesto',
  FACTURA: 'Factura',
  MENSAJE: 'Mensaje',
  ENTREGA: 'Entrega',
  CONTROL_CALIDAD: 'Control de calidad',
  GARANTIA: 'Garantía',
  SISTEMA: 'Sistema',
};
export const ATTACHMENT_KIND: Record<string, string> = {
  FOTO_RECEPCION: 'Foto de recepción',
  FOTO_SALIDA: 'Foto de salida',
  FOTO_TECNICA: 'Foto técnica',
  FOTO_EQUIPO: 'Foto del equipo',
  DOCUMENTO: 'Documento',
  FIRMA_RECEPCION: 'Firma de recepción',
  FIRMA_ENTREGA: 'Firma de entrega',
  LOGO: 'Logotipo',
};

export const QUOTE_STATUS: Record<string, string> = {
  BORRADOR: 'Borrador',
  ENVIADO: 'Enviado',
  PENDIENTE_APROBACION: 'Pendiente de aprobación',
  APROBADO: 'Aprobado',
  RECHAZADO: 'Rechazado',
  CADUCADO: 'Caducado',
};
export const QUOTE_STATUS_TONE: Record<string, Tone> = {
  BORRADOR: 'gray',
  ENVIADO: 'violet',
  PENDIENTE_APROBACION: 'orange',
  APROBADO: 'green',
  RECHAZADO: 'red',
  CADUCADO: 'gray',
};
export const QUOTE_EVENT: Record<string, string> = {
  CREADO: 'Creado',
  MODIFICADO: 'Modificado',
  ENVIADO: 'Enviado al cliente',
  VISUALIZADO: 'Visualizado por el cliente',
  APROBADO: 'Aprobado',
  RECHAZADO: 'Rechazado',
  CADUCADO: 'Caducado',
  REABIERTO: 'Reabierto',
  PDF_DESCARGADO: 'PDF descargado',
};
export const DECISION_CHANNEL: Record<string, string> = {
  PORTAL: 'Portal del cliente',
  ENLACE_PUBLICO: 'Consulta pública',
  PRESENCIAL: 'Presencial',
  TELEFONO: 'Teléfono',
  EMAIL: 'Correo electrónico',
};
export const LINE_TYPE: Record<string, string> = {
  MANO_OBRA: 'Mano de obra',
  REPUESTO: 'Repuesto',
  MATERIAL: 'Material',
  DESPLAZAMIENTO: 'Desplazamiento',
  SERVICIO: 'Servicio',
  OTRO: 'Otro',
};

export const INVOICE_TYPE: Record<string, string> = { ORDINARIA: 'Factura', SIMPLIFICADA: 'Simplificada', RECTIFICATIVA: 'Rectificativa' };
export const INVOICE_STATUS: Record<string, string> = { BORRADOR: 'Borrador', EMITIDA: 'Emitida', ANULADA: 'Anulada' };
export const INVOICE_STATUS_TONE: Record<string, Tone> = { BORRADOR: 'gray', EMITIDA: 'blue', ANULADA: 'red' };
export const PAYMENT_STATUS: Record<string, string> = { PENDIENTE: 'Pendiente', PARCIAL: 'Pago parcial', PAGADA: 'Pagada' };
export const PAYMENT_STATUS_TONE: Record<string, Tone> = { PENDIENTE: 'orange', PARCIAL: 'amber', PAGADA: 'green' };
export const PAYMENT_METHOD: Record<string, string> = {
  EFECTIVO: 'Efectivo',
  TARJETA: 'Tarjeta',
  TRANSFERENCIA: 'Transferencia bancaria',
  BIZUM: 'Bizum',
  DOMICILIACION: 'Domiciliación',
  OTRO: 'Otro',
};
export const VERIFACTU_STATUS: Record<string, string> = {
  NO_APLICA: 'No aplica',
  PENDIENTE: 'Pendiente de envío',
  ENVIADO: 'Enviado',
  ACEPTADO: 'Aceptado por la AEAT',
  RECHAZADO: 'Rechazado por la AEAT',
};

export const PART_REQUEST_STATUS: Record<string, string> = { SOLICITADO: 'Solicitado', PEDIDO: 'Pedido', RECIBIDO: 'Recibido', CANCELADO: 'Cancelado' };
export const PART_REQUEST_TONE: Record<string, Tone> = { SOLICITADO: 'orange', PEDIDO: 'blue', RECIBIDO: 'green', CANCELADO: 'gray' };
export const MOVEMENT_TYPE: Record<string, string> = {
  ENTRADA: 'Entrada',
  SALIDA: 'Salida',
  AJUSTE: 'Ajuste',
  CONSUMO_TICKET: 'Consumo en reparación',
  DEVOLUCION_TICKET: 'Devolución de reparación',
};
export const SERIAL_STATUS: Record<string, string> = { EN_STOCK: 'En stock', USADO: 'Usado', BAJA: 'Baja' };

export const NOTIFICATION_EVENT: Record<string, string> = {
  EQUIPO_REGISTRADO: 'Equipo registrado',
  TICKET_ABIERTO: 'Ticket abierto',
  DIAGNOSTICO_COMPLETADO: 'Diagnóstico realizado',
  PRESUPUESTO_ENVIADO: 'Presupuesto enviado',
  PRESUPUESTO_APROBADO: 'Presupuesto aprobado',
  REPARACION_RETRASADA: 'Retraso en la reparación',
  REPARACION_TERMINADA: 'Reparación finalizada',
  LISTO_PARA_RECOGER: 'Equipo listo para recoger',
  EQUIPO_ENTREGADO: 'Equipo entregado',
  FACTURA_EMITIDA: 'Factura emitida',
  MENSAJE_SAT: 'Mensaje del servicio técnico',
  ACCESO_PORTAL: 'Acceso al portal',
  RESTABLECER_CONTRASENA: 'Restablecer contraseña',
};
export const MESSAGE_CHANNEL: Record<string, string> = { EMAIL: 'Correo', WHATSAPP: 'WhatsApp' };
export const MESSAGE_STATUS: Record<string, string> = { PENDIENTE: 'Pendiente', ENVIADO: 'Enviado', ERROR: 'Error', NO_CONFIGURADO: 'Canal no configurado' };
export const MESSAGE_STATUS_TONE: Record<string, Tone> = { PENDIENTE: 'orange', ENVIADO: 'green', ERROR: 'red', NO_CONFIGURADO: 'gray' };

export const APPOINTMENT_TYPE: Record<string, string> = {
  RECEPCION: 'Recepción de equipo',
  VISITA_DOMICILIO: 'Visita a domicilio',
  ENTREGA: 'Entrega',
  REVISION: 'Revisión',
  REUNION: 'Reunión',
  OTRO: 'Otro',
};
export const APPOINTMENT_STATUS: Record<string, string> = {
  PROGRAMADA: 'Programada',
  CONFIRMADA: 'Confirmada',
  COMPLETADA: 'Completada',
  CANCELADA: 'Cancelada',
  NO_PRESENTADO: 'No presentado',
};
export const APPOINTMENT_STATUS_TONE: Record<string, Tone> = {
  PROGRAMADA: 'blue',
  CONFIRMADA: 'teal',
  COMPLETADA: 'green',
  CANCELADA: 'gray',
  NO_PRESENTADO: 'red',
};
export const BACKUP_STATUS: Record<string, string> = { EN_CURSO: 'En curso', COMPLETADA: 'Completada', ERROR: 'Error' };

export const options = (rec: Record<string, string>) => Object.entries(rec).map(([value, label]) => ({ value, label }));
