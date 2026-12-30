import type {
  AppointmentStatus,
  AppointmentType,
  IncidentType,
  InvoiceType,
  LineType,
  PaymentMethod,
  PaymentStatus,
  QuoteStatus,
  TicketOutcome,
  TicketPriority,
  TicketStatus,
} from '../generated/prisma/enums.js';

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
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

export const PRIORITY_LABELS: Record<TicketPriority, string> = { BAJA: 'Baja', NORMAL: 'Normal', ALTA: 'Alta', CRITICA: 'Crítica' };

export const INCIDENT_LABELS: Record<IncidentType, string> = {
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

export const OUTCOME_LABELS: Record<TicketOutcome, string> = {
  REPARADO: 'Reparado',
  NO_REPARABLE: 'No reparable',
  PRESUPUESTO_RECHAZADO: 'Presupuesto rechazado',
  CANCELADO: 'Cancelado',
};

export const QUOTE_STATUS_LABELS: Record<QuoteStatus, string> = {
  BORRADOR: 'Borrador',
  ENVIADO: 'Enviado',
  PENDIENTE_APROBACION: 'Pendiente de aprobación',
  APROBADO: 'Aprobado',
  RECHAZADO: 'Rechazado',
  CADUCADO: 'Caducado',
};

export const LINE_TYPE_LABELS: Record<LineType, string> = {
  MANO_OBRA: 'Mano de obra',
  REPUESTO: 'Repuesto',
  MATERIAL: 'Material',
  DESPLAZAMIENTO: 'Desplazamiento',
  SERVICIO: 'Servicio',
  OTRO: 'Otro',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  EFECTIVO: 'Efectivo',
  TARJETA: 'Tarjeta',
  TRANSFERENCIA: 'Transferencia bancaria',
  BIZUM: 'Bizum',
  DOMICILIACION: 'Domiciliación',
  OTRO: 'Otro',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = { PENDIENTE: 'Pendiente', PARCIAL: 'Pago parcial', PAGADA: 'Pagada' };

export const INVOICE_TYPE_LABELS: Record<InvoiceType, string> = {
  ORDINARIA: 'Factura',
  SIMPLIFICADA: 'Factura simplificada',
  RECTIFICATIVA: 'Factura rectificativa',
};

export const APPOINTMENT_TYPE_LABELS: Record<AppointmentType, string> = {
  RECEPCION: 'Recepción de equipo',
  VISITA_DOMICILIO: 'Visita a domicilio',
  ENTREGA: 'Entrega',
  REVISION: 'Revisión',
  REUNION: 'Reunión',
  OTRO: 'Otro',
};

export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  PROGRAMADA: 'Programada',
  CONFIRMADA: 'Confirmada',
  COMPLETADA: 'Completada',
  CANCELADA: 'Cancelada',
  NO_PRESENTADO: 'No presentado',
};

export const fmtDate = (d: Date | null | undefined) =>
  d ? new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d) : '';

export const fmtDateTime = (d: Date | null | undefined) =>
  d
    ? new Intl.DateTimeFormat('es-ES', {
        timeZone: 'Europe/Madrid',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(d)
    : '';
