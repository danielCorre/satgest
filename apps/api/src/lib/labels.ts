import type {
  IncidentType,
  LineType,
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
