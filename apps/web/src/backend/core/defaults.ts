/** Valores iniciales de la configuración (los mismos que instalaba la versión con servidor). */
export const RECEPTION_CONDITIONS = `1. El cliente declara ser el propietario del equipo o estar autorizado para su depósito.
2. El diagnóstico se realizará en el menor plazo posible. Si la reparación supera el importe autorizado se enviará un presupuesto, que deberá ser aceptado antes de iniciar los trabajos.
3. Los presupuestos no aceptados podrán devengar los gastos de diagnóstico indicados en recepción.
4. El SAT no se responsabiliza de la pérdida de datos. Se recomienda realizar una copia de seguridad antes del depósito. La copia de seguridad solo se realizará si el cliente la solicita expresamente.
5. Transcurridos tres meses desde la comunicación de que el equipo está reparado o disponible, sin que sea retirado, podrán aplicarse gastos de custodia conforme a la normativa aplicable.
6. Es imprescindible presentar este resguardo o acreditar la identidad del titular para retirar el equipo.`;

export const QUOTE_CONDITIONS = `Presupuesto válido hasta la fecha indicada. Los precios incluyen la mano de obra y los materiales detallados. Cualquier trabajo adicional no incluido requerirá un nuevo presupuesto. La aceptación del presupuesto autoriza el inicio de la reparación. Las reparaciones tienen la garantía indicada en el justificante de entrega.`;

export const DELIVERY_CONDITIONS = `El cliente declara recibir el equipo y los accesorios indicados en las condiciones descritas, habiendo comprobado su funcionamiento. La reparación está garantizada durante el plazo indicado, cubriendo exclusivamente la avería reparada y las piezas sustituidas. La garantía no cubre daños por mal uso, golpes, líquidos o manipulación por terceros.`;

export const PRIVACY = `Responsable: la empresa indicada en la cabecera. Finalidad: gestionar la reparación del equipo y las comunicaciones relacionadas con el servicio. Legitimación: ejecución del contrato de servicio y obligaciones legales. Conservación: durante la relación y los plazos legales aplicables. Derechos: puede ejercer sus derechos de acceso, rectificación, supresión, oposición, limitación y portabilidad dirigiéndose a la dirección de la empresa, así como reclamar ante la Agencia Española de Protección de Datos (www.aepd.es).`;


export const CATEGORIES = [
  'Ordenador de sobremesa',
  'Portátil',
  'Servidor',
  'Impresora',
  'Monitor',
  'Tablet',
  'Teléfono móvil',
  'Consola',
  'Televisor',
  'Equipo de sonido',
  'Sistema electrónico industrial',
  'Otro dispositivo electrónico',
];

export const TAX_RATES = [
  { name: 'IVA general', rate: 21, isDefault: true },
  { name: 'IVA reducido', rate: 10, isDefault: false },
  { name: 'IVA superreducido', rate: 4, isDefault: false },
  { name: 'Exento', rate: 0, isDefault: false },
];

export const DEPARTMENTS = ['Informática', 'Electrónica', 'Electrónica industrial'];

/** Configuración de empresa por defecto. */
export const COMPANY_DEFAULTS = {
  name: 'Fundación Juan XXIII',
  legalName: 'Fundación Juan XXIII',
  taxId: '',
  address: null as string | null,
  postalCode: null as string | null,
  city: null as string | null,
  province: null as string | null,
  country: 'España',
  phone: null as string | null,
  email: null as string | null,
  website: null as string | null,
  logoFileId: null as string | null,
  defaultTaxRate: 21,
  hourlyRate: 35,
  quoteValidityDays: 30,
  warrantyDays: 90,
  defaultRepairDays: 7,
  accessCodeRetentionDays: 7,
  requireQualityControl: true,
  labelWidthMm: 89,
  labelHeightMm: 36,
  receptionConditions: RECEPTION_CONDITIONS,
  quoteConditions: QUOTE_CONDITIONS,
  deliveryConditions: DELIVERY_CONDITIONS,
  privacyNotice: PRIVACY,
  notifyByEmail: true,
  notifyByWhatsapp: false,
};
export type Company = typeof COMPANY_DEFAULTS & { updatedAt?: string };
