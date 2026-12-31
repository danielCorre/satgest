import type { Role } from "./types";

/** Catálogo de permisos. La autorización se aplica siempre en el backend. */
export const PERMISSIONS = [
  'dashboard.view',
  'clients.view',
  'clients.create',
  'clients.update',
  'clients.delete',
  'clients.portal',
  'devices.view',
  'devices.create',
  'devices.update',
  'devices.delete',
  'tickets.view',
  'tickets.viewAll',
  'tickets.create',
  'tickets.update',
  'tickets.assign',
  'tickets.deliver',
  'tickets.cancel',
  'tickets.qc',
  'tickets.accessCode.view',
  'tickets.accessCode.manage',
  'intake.manage',
  'tech.work',
  'quotes.view',
  'quotes.create',
  'quotes.send',
  'quotes.decide',
  'communications.view',
  'templates.manage',
  'reports.view',
  'users.manage',
  'settings.manage',
  'audit.view',
  'backups.manage',
  'portal.access',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const RECEPCION: Permission[] = [
  'dashboard.view',
  'clients.view',
  'clients.create',
  'clients.update',
  'clients.portal',
  'devices.view',
  'devices.create',
  'devices.update',
  'tickets.view',
  'tickets.viewAll',
  'tickets.create',
  'tickets.update',
  'tickets.deliver',
  'tickets.cancel',
  'tickets.accessCode.manage',
  'intake.manage',
  'quotes.view',
  'quotes.create',
  'quotes.send',
  'quotes.decide',
  'communications.view',
];

const TECNICO: Permission[] = [
  'dashboard.view',
  'clients.view',
  'devices.view',
  'devices.update',
  'tickets.view',
  'tickets.accessCode.view',
  'intake.manage',
  'tech.work',
  'quotes.view',
  'quotes.create',
];

const RESPONSABLE_TECNICO: Permission[] = [
  ...new Set<Permission>([
    ...TECNICO,
    'devices.create',
    'tickets.viewAll',
    'tickets.create',
    'tickets.update',
    'tickets.assign',
    'tickets.deliver',
    'tickets.cancel',
    'tickets.qc',
    'tickets.accessCode.manage',
    'quotes.send',
    'quotes.decide',
    'communications.view',
    'reports.view',
  ]),
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  ADMIN: PERMISSIONS.filter((p) => p !== 'portal.access'),
  RECEPCION,
  TECNICO,
  RESPONSABLE_TECNICO,
  CLIENTE: ['portal.access'],
};

export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Administrador',
  RECEPCION: 'Recepción',
  TECNICO: 'Técnico',
  RESPONSABLE_TECNICO: 'Responsable técnico',
  CLIENTE: 'Cliente',
};

export const STAFF_ROLES: Role[] = ['ADMIN', 'RECEPCION', 'TECNICO', 'RESPONSABLE_TECNICO'];

/** Roles que reparan: se les pueden asignar tickets y cuentan en la carga del taller. */
export const TECH_ROLES: readonly Role[] = ['TECNICO', 'RESPONSABLE_TECNICO', 'ADMIN'];
export const isTechnician = (role: Role) => TECH_ROLES.includes(role);

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
