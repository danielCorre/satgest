import type { Role } from '../generated/prisma/enums.js';

/** Catálogo de permisos. La autorización se aplica siempre en el backend. */
export const PERMISSIONS = [
  'dashboard.view',
  'dashboard.financial',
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
  'tech.work',
  'quotes.view',
  'quotes.create',
  'quotes.send',
  'quotes.decide',
  'invoices.view',
  'invoices.create',
  'invoices.issue',
  'invoices.payments',
  'inventory.view',
  'inventory.manage',
  'inventory.movements',
  'suppliers.view',
  'suppliers.manage',
  'partRequests.manage',
  'appointments.view',
  'appointments.manage',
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
  'quotes.view',
  'quotes.create',
  'quotes.send',
  'quotes.decide',
  'invoices.view',
  'invoices.create',
  'invoices.payments',
  'inventory.view',
  'suppliers.view',
  'appointments.view',
  'appointments.manage',
  'communications.view',
];

const TECNICO: Permission[] = [
  'dashboard.view',
  'clients.view',
  'devices.view',
  'devices.update',
  'tickets.view',
  'tickets.accessCode.view',
  'tech.work',
  'quotes.view',
  'quotes.create',
  'inventory.view',
  'suppliers.view',
  'appointments.view',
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
    'inventory.manage',
    'inventory.movements',
    'suppliers.manage',
    'partRequests.manage',
    'appointments.manage',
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

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}
