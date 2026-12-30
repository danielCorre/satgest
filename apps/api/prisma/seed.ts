/**
 * Datos iniciales imprescindibles para poner el sistema en marcha:
 * configuración de empresa, tipos de IVA, categorías de dispositivos, sucursal principal,
 * departamentos, plantillas de comunicaciones y el usuario administrador.
 * Es idempotente: puede ejecutarse varias veces sin duplicar información.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { hash } from '@node-rs/argon2';
import { PrismaClient } from '../src/generated/prisma/client.js';
import type { MessageChannel, NotificationEvent } from '../src/generated/prisma/enums.js';
import { DEFAULT_TEMPLATES as TEMPLATES, type Tpl } from '../src/modules/notifications/default-templates.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

const RECEPTION_CONDITIONS = `1. El cliente declara ser el propietario del equipo o estar autorizado para su depósito.
2. El diagnóstico se realizará en el menor plazo posible. Si la reparación supera el importe autorizado se enviará un presupuesto, que deberá ser aceptado antes de iniciar los trabajos.
3. Los presupuestos no aceptados podrán devengar los gastos de diagnóstico indicados en recepción.
4. El SAT no se responsabiliza de la pérdida de datos. Se recomienda realizar una copia de seguridad antes del depósito. La copia de seguridad solo se realizará si el cliente la solicita expresamente.
5. Transcurridos tres meses desde la comunicación de que el equipo está reparado o disponible, sin que sea retirado, podrán aplicarse gastos de custodia conforme a la normativa aplicable.
6. Es imprescindible presentar este resguardo o acreditar la identidad del titular para retirar el equipo.`;

const QUOTE_CONDITIONS = `Presupuesto válido hasta la fecha indicada. Los precios incluyen la mano de obra y los materiales detallados. Cualquier trabajo adicional no incluido requerirá un nuevo presupuesto. La aceptación del presupuesto autoriza el inicio de la reparación. Las reparaciones tienen la garantía indicada en el justificante de entrega.`;

const DELIVERY_CONDITIONS = `El cliente declara recibir el equipo y los accesorios indicados en las condiciones descritas, habiendo comprobado su funcionamiento. La reparación está garantizada durante el plazo indicado, cubriendo exclusivamente la avería reparada y las piezas sustituidas. La garantía no cubre daños por mal uso, golpes, líquidos o manipulación por terceros.`;

const PRIVACY = `Responsable: la empresa indicada en la cabecera. Finalidad: gestionar la reparación del equipo, la facturación y las comunicaciones relacionadas con el servicio. Legitimación: ejecución del contrato de servicio y obligaciones legales. Conservación: durante la relación y los plazos legales aplicables. Derechos: puede ejercer sus derechos de acceso, rectificación, supresión, oposición, limitación y portabilidad dirigiéndose a la dirección de la empresa, así como reclamar ante la Agencia Española de Protección de Datos (www.aepd.es).`;


const CATEGORIES = [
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

async function main() {
  await prisma.companySettings.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      name: process.env.SEED_COMPANY_NAME?.trim() || 'Mi Servicio Técnico',
      legalName: process.env.SEED_COMPANY_LEGAL_NAME?.trim() || 'Mi Servicio Técnico S.L.',
      taxId: process.env.SEED_COMPANY_TAX_ID?.trim() || 'B00000000',
      receptionConditions: RECEPTION_CONDITIONS,
      quoteConditions: QUOTE_CONDITIONS,
      deliveryConditions: DELIVERY_CONDITIONS,
      privacyNotice: PRIVACY,
      invoiceFooter: null,
    },
  });

  const rates = [
    { name: 'IVA general', rate: 21, isDefault: true },
    { name: 'IVA reducido', rate: 10, isDefault: false },
    { name: 'IVA superreducido', rate: 4, isDefault: false },
    { name: 'Exento', rate: 0, isDefault: false },
  ];
  for (const r of rates) await prisma.taxRate.upsert({ where: { rate: r.rate }, update: {}, create: r });

  for (const [i, name] of CATEGORIES.entries()) {
    await prisma.deviceCategory.upsert({ where: { name }, update: {}, create: { name, sortOrder: i } });
  }

  const branch = await prisma.branch.upsert({ where: { code: 'CENTRAL' }, update: {}, create: { code: 'CENTRAL', name: 'Sede central' } });
  for (const name of ['Informática', 'Electrónica', 'Electrónica industrial']) {
    await prisma.department.upsert({ where: { name }, update: {}, create: { name } });
  }

  for (const [event, channels] of Object.entries(TEMPLATES) as [NotificationEvent, (typeof TEMPLATES)[NotificationEvent]][]) {
    for (const [channel, tpl] of Object.entries(channels) as [MessageChannel, Tpl][]) {
      await prisma.messageTemplate.upsert({
        where: { event_channel: { event, channel } },
        update: {},
        create: { event, channel, subject: tpl.subject ?? null, body: tpl.body },
      });
    }
  }

  const adminEmail = (process.env.SEED_ADMIN_EMAIL?.trim() || 'admin@satgest.local').toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: adminEmail } });
  // Una variable vacía (p. ej. en una plantilla .env) cuenta como no definida.
  const seedPassword = process.env.SEED_ADMIN_PASSWORD?.trim() || undefined;
  if (seedPassword && !(seedPassword.length >= 10 && /[a-zA-Z]/.test(seedPassword) && /\d/.test(seedPassword))) {
    throw new Error('SEED_ADMIN_PASSWORD debe tener al menos 10 caracteres, con letras y números');
  }
  if (!existing) {
    const password = seedPassword ?? `Sat-${crypto.randomBytes(6).toString('base64url')}9`;
    await prisma.user.create({
      data: {
        email: adminEmail,
        name: 'Administrador',
        role: 'ADMIN',
        branchId: branch.id,
        passwordHash: await hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1 }),
        mustChangePassword: !seedPassword,
      },
    });
    console.log('──────────────────────────────────────────────');
    console.log(' Usuario administrador creado');
    console.log(`   Email:      ${adminEmail}`);
    console.log(`   Contraseña: ${password}`);
    console.log(seedPassword ? '' : '   (se pedirá cambiarla en el primer acceso)');
    console.log('──────────────────────────────────────────────');
  }
  console.log('Datos iniciales cargados correctamente.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
