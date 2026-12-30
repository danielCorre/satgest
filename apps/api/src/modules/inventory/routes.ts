import { Router } from 'express';
import { z } from 'zod';
import { audit, diff } from '../../lib/audit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { sendExport } from '../../lib/export.js';
import { body, optEmail, optStr, pageArgs, paged, paginationSchema, param, query, reqStr } from '../../lib/http.js';
import { nextProductCode } from '../../lib/numbering.js';
import { prisma } from '../../lib/prisma.js';
import { requirePermission } from '../../middleware/auth.js';
import { checkLowStock, moveStock } from './service.js';
import type { Prisma } from '../../generated/prisma/client.js';

export const inventoryRouter = Router();

const MOVEMENT_LABELS = { ENTRADA: 'Entrada', SALIDA: 'Salida', AJUSTE: 'Ajuste', CONSUMO_TICKET: 'Consumo en reparación', DEVOLUCION_TICKET: 'Devolución de reparación' };

// ───────────────────────── Productos ─────────────────────────

const productSchema = z.object({
  code: optStr(30),
  reference: optStr(100),
  name: reqStr(200, 'El nombre es obligatorio'),
  description: optStr(5000),
  category: optStr(100),
  manufacturer: optStr(100),
  supplierId: optStr(40),
  purchasePrice: z.coerce.number().min(0).max(1_000_000).default(0),
  salePrice: z.coerce.number().min(0).max(1_000_000).default(0),
  taxRate: z.coerce.number().min(0).max(100).default(21),
  minStock: z.coerce.number().int().min(0).max(1_000_000).default(0),
  location: optStr(100),
  serialTracked: z.boolean().default(false),
  active: z.boolean().default(true),
  initialStock: z.coerce.number().int().min(0).max(1_000_000).default(0),
  initialSerials: z.array(z.string().trim().min(1).max(100)).default([]),
});

const productList = paginationSchema.extend({
  category: z.string().optional(),
  supplierId: z.string().optional(),
  lowStock: z.enum(['true']).optional(),
  active: z.enum(['true', 'false', 'all']).default('true'),
  export: z.enum(['csv', 'xlsx']).optional(),
});

inventoryRouter.get('/products', requirePermission('inventory.view'), async (req, res) => {
  const q = query(req, productList);
  const where: Prisma.ProductWhereInput = {
    category: q.category,
    supplierId: q.supplierId,
    active: q.active === 'all' ? undefined : q.active === 'true',
    OR: q.q
      ? [
          { name: { contains: q.q, mode: 'insensitive' } },
          { code: { contains: q.q, mode: 'insensitive' } },
          { reference: { contains: q.q, mode: 'insensitive' } },
          { manufacturer: { contains: q.q, mode: 'insensitive' } },
        ]
      : undefined,
  };
  let ids: string[] | undefined;
  if (q.lowStock) {
    const low = await prisma.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Product" WHERE "active" = true AND "minStock" > 0 AND "stock" <= "minStock"`;
    ids = low.map((r) => r.id);
    where.id = { in: ids };
  }
  const include = { supplier: { select: { id: true, name: true } } } as const;
  const orderBy = { [['name', 'code', 'stock', 'category'].includes(q.sort ?? '') ? q.sort! : 'name']: q.sort ? q.dir : 'asc' } as Prisma.ProductOrderByWithRelationInput;
  if (q.export) {
    const rows = await prisma.product.findMany({ where, include, orderBy, take: 50_000 });
    return sendExport(res, q.export, 'inventario', [
      { header: 'Código', value: (p) => p.code },
      { header: 'Referencia', value: (p) => p.reference },
      { header: 'Nombre', value: (p) => p.name, width: 35 },
      { header: 'Categoría', value: (p) => p.category },
      { header: 'Fabricante', value: (p) => p.manufacturer },
      { header: 'Proveedor', value: (p) => p.supplier?.name },
      { header: 'Precio compra', value: (p) => p.purchasePrice.toNumber(), money: true },
      { header: 'Precio venta', value: (p) => p.salePrice.toNumber(), money: true },
      { header: 'Stock', value: (p) => p.stock },
      { header: 'Stock mínimo', value: (p) => p.minStock },
      { header: 'Ubicación', value: (p) => p.location },
      { header: 'Valor stock', value: (p) => p.purchasePrice.toNumber() * p.stock, money: true },
    ], rows);
  }
  const [items, total] = await Promise.all([prisma.product.findMany({ where, include, orderBy, ...pageArgs(q) }), prisma.product.count({ where })]);
  res.json(paged(items.map((p) => ({ ...p, lowStock: p.minStock > 0 && p.stock <= p.minStock })), total, q));
});

inventoryRouter.get('/categories', requirePermission('inventory.view'), async (_req, res) => {
  const rows = await prisma.product.findMany({ where: { category: { not: null } }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } });
  res.json(rows.map((r) => r.category));
});

inventoryRouter.get('/summary', requirePermission('inventory.view'), async (_req, res) => {
  const [value] = await prisma.$queryRaw<{ value: number | null; units: bigint | null; products: bigint; low: bigint }[]>`
    SELECT SUM("stock" * "purchasePrice")::float AS value, SUM("stock") AS units, COUNT(*) AS products,
           COUNT(*) FILTER (WHERE "minStock" > 0 AND "stock" <= "minStock") AS low
    FROM "Product" WHERE "active" = true`;
  const openRequests = await prisma.partRequest.count({ where: { status: { in: ['SOLICITADO', 'PEDIDO'] } } });
  res.json({ stockValue: value?.value ?? 0, units: Number(value?.units ?? 0), products: Number(value?.products ?? 0), lowStock: Number(value?.low ?? 0), openRequests });
});

inventoryRouter.post('/products', requirePermission('inventory.manage'), async (req, res) => {
  const { initialStock, initialSerials, ...data } = body(req, productSchema);
  if (data.serialTracked && initialSerials.length !== initialStock) throw badRequest(`Indique ${initialStock} número(s) de serie para el stock inicial`);
  const product = await prisma.$transaction(async (tx) => {
    const p = await tx.product.create({ data: { ...data, code: data.code?.toUpperCase() ?? (await nextProductCode(tx)) } });
    if (initialStock > 0) {
      if (data.serialTracked) await tx.productSerial.createMany({ data: initialSerials.map((s) => ({ productId: p.id, serialNumber: s })) });
      await moveStock(tx, { productId: p.id, type: 'ENTRADA', quantity: initialStock, unitCost: data.purchasePrice, reason: 'Stock inicial', serials: initialSerials, userId: req.auth!.user.id });
      // Devuelve el producto con el stock ya actualizado por el movimiento inicial.
      return tx.product.findUniqueOrThrow({ where: { id: p.id } });
    }
    return p;
  });
  await audit(req, { action: 'CREAR', entity: 'Product', entityId: product.id, summary: `${product.code} ${product.name}` });
  res.status(201).json(product);
});

inventoryRouter.get('/products/:id', requirePermission('inventory.view'), async (req, res) => {
  const product = await prisma.product.findUnique({
    where: { id: param(req, 'id') },
    include: {
      supplier: true,
      serials: { where: { status: 'EN_STOCK' }, orderBy: { createdAt: 'asc' } },
      movements: {
        orderBy: { createdAt: 'desc' },
        take: 200,
        include: { user: { select: { name: true } }, ticket: { select: { id: true, number: true } }, supplier: { select: { id: true, name: true } } },
      },
    },
  });
  if (!product) throw notFound('Producto');
  res.json({ ...product, lowStock: product.minStock > 0 && product.stock <= product.minStock });
});

inventoryRouter.get('/products/:id/serials', requirePermission('inventory.view'), async (req, res) => {
  res.json(await prisma.productSerial.findMany({ where: { productId: param(req, 'id'), status: 'EN_STOCK' }, orderBy: { createdAt: 'asc' } }));
});

inventoryRouter.patch('/products/:id', requirePermission('inventory.manage'), async (req, res) => {
  const id = param(req, 'id');
  const data = body(req, productSchema.omit({ initialStock: true, initialSerials: true }).partial());
  const before = await prisma.product.findUnique({ where: { id } });
  if (!before) throw notFound('Producto');
  if (data.serialTracked !== undefined && data.serialTracked !== before.serialTracked && before.stock > 0) {
    throw conflict('No se puede cambiar el control por número de serie con stock disponible');
  }
  const product = await prisma.product.update({ where: { id }, data: { ...data, code: data.code?.toUpperCase() } });
  await audit(req, { action: 'MODIFICAR', entity: 'Product', entityId: id, summary: product.code, changes: diff(before, data) });
  res.json(product);
});

inventoryRouter.delete('/products/:id', requirePermission('inventory.manage'), async (req, res) => {
  const id = param(req, 'id');
  const used = await prisma.stockMovement.count({ where: { productId: id } });
  const inDocs = (await prisma.ticketMaterial.count({ where: { productId: id } })) + (await prisma.quoteLine.count({ where: { productId: id } })) + (await prisma.invoiceLine.count({ where: { productId: id } }));
  if (used || inDocs) {
    await prisma.product.update({ where: { id }, data: { active: false } });
    await audit(req, { action: 'DESACTIVAR', entity: 'Product', entityId: id });
    return res.json({ ok: true, deactivated: true });
  }
  await prisma.product.delete({ where: { id } });
  await audit(req, { action: 'ELIMINAR', entity: 'Product', entityId: id });
  res.json({ ok: true, deleted: true });
});

// ───────────────────────── Movimientos ─────────────────────────

inventoryRouter.get('/movements', requirePermission('inventory.view'), async (req, res) => {
  const q = query(
    req,
    paginationSchema.extend({
      productId: z.string().optional(),
      type: z.enum(['ENTRADA', 'SALIDA', 'AJUSTE', 'CONSUMO_TICKET', 'DEVOLUCION_TICKET']).optional(),
      from: z.coerce.date().optional(),
      to: z.coerce.date().optional(),
      export: z.enum(['csv', 'xlsx']).optional(),
    }),
  );
  const where: Prisma.StockMovementWhereInput = {
    productId: q.productId,
    type: q.type,
    createdAt: q.from || q.to ? { gte: q.from, lte: q.to ? new Date(q.to.getTime() + 86_399_999) : undefined } : undefined,
    OR: q.q ? [{ product: { name: { contains: q.q, mode: 'insensitive' } } }, { product: { code: { contains: q.q, mode: 'insensitive' } } }, { documentRef: { contains: q.q, mode: 'insensitive' } }] : undefined,
  };
  const include = {
    product: { select: { id: true, code: true, name: true } },
    user: { select: { name: true } },
    ticket: { select: { id: true, number: true } },
    supplier: { select: { id: true, name: true } },
  } as const;
  if (q.export) {
    const rows = await prisma.stockMovement.findMany({ where, include, orderBy: { createdAt: 'desc' }, take: 100_000 });
    return sendExport(res, q.export, 'movimientos-stock', [
      { header: 'Fecha', value: (m) => m.createdAt },
      { header: 'Código', value: (m) => m.product.code },
      { header: 'Producto', value: (m) => m.product.name, width: 30 },
      { header: 'Tipo', value: (m) => MOVEMENT_LABELS[m.type] },
      { header: 'Cantidad', value: (m) => m.quantity },
      { header: 'Stock resultante', value: (m) => m.stockAfter },
      { header: 'Coste unitario', value: (m) => m.unitCost?.toNumber(), money: true },
      { header: 'Motivo', value: (m) => m.reason, width: 30 },
      { header: 'Documento', value: (m) => m.documentRef },
      { header: 'Ticket', value: (m) => m.ticket?.number },
      { header: 'Proveedor', value: (m) => m.supplier?.name },
      { header: 'Usuario', value: (m) => m.user.name },
    ], rows);
  }
  const [items, total] = await Promise.all([
    prisma.stockMovement.findMany({ where, include, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    prisma.stockMovement.count({ where }),
  ]);
  res.json(paged(items, total, q));
});

inventoryRouter.post('/movements', requirePermission('inventory.movements'), async (req, res) => {
  const data = body(
    req,
    z.object({
      productId: reqStr(40),
      type: z.enum(['ENTRADA', 'SALIDA', 'AJUSTE']),
      quantity: z.coerce.number().int().min(0).max(1_000_000),
      unitCost: z.coerce.number().min(0).max(1_000_000).optional(),
      reason: optStr(300),
      documentRef: optStr(100),
      supplierId: optStr(40),
      serials: z.array(z.string().trim().min(1).max(100)).default([]),
    }),
  );
  const product = await prisma.product.findUnique({ where: { id: data.productId } });
  if (!product) throw notFound('Producto');
  if (data.type !== 'AJUSTE' && data.quantity === 0) throw badRequest('La cantidad debe ser mayor que 0');
  if (data.type === 'AJUSTE' && !data.reason) throw badRequest('Indique el motivo del ajuste de inventario');

  const movement = await prisma.$transaction(async (tx) => {
    let delta = data.type === 'ENTRADA' ? data.quantity : data.type === 'SALIDA' ? -data.quantity : data.quantity - product.stock;
    if (product.serialTracked) {
      if (data.type === 'AJUSTE') throw badRequest('En productos con nº de serie use entradas y salidas indicando los números de serie');
      if (data.serials.length !== data.quantity) throw badRequest(`Indique ${data.quantity} número(s) de serie`);
      if (data.type === 'ENTRADA') {
        await tx.productSerial.createMany({ data: data.serials.map((s) => ({ productId: product.id, serialNumber: s })) });
      } else {
        const found = await tx.productSerial.updateMany({ where: { productId: product.id, serialNumber: { in: data.serials }, status: 'EN_STOCK' }, data: { status: 'BAJA' } });
        if (found.count !== data.serials.length) throw badRequest('Alguno de los números de serie no está en stock');
      }
    }
    if (delta === 0) throw badRequest('El stock indicado coincide con el actual');
    return moveStock(tx, {
      productId: product.id,
      type: data.type,
      quantity: delta,
      unitCost: data.unitCost,
      reason: data.reason,
      documentRef: data.documentRef,
      supplierId: data.supplierId,
      serials: data.serials,
      userId: req.auth!.user.id,
    });
  });
  await checkLowStock([product.id]);
  await audit(req, { action: 'MOVIMIENTO_STOCK', entity: 'Product', entityId: product.id, summary: `${MOVEMENT_LABELS[data.type]} ${movement.quantity} → ${movement.stockAfter}` });
  res.status(201).json(movement);
});

// ───────────────────────── Proveedores ─────────────────────────

const supplierSchema = z.object({
  name: reqStr(200),
  taxId: optStr(30),
  contactPerson: optStr(150),
  phone: optStr(30),
  email: optEmail,
  address: optStr(300),
  website: optStr(200),
  paymentTerms: optStr(200),
  notes: optStr(5000),
  active: z.boolean().default(true),
});

inventoryRouter.get('/suppliers', requirePermission('suppliers.view', 'inventory.view'), async (req, res) => {
  const q = query(req, paginationSchema.extend({ active: z.enum(['true', 'false', 'all']).default('true'), pageSize: z.coerce.number().int().min(1).max(500).default(100) }));
  const where: Prisma.SupplierWhereInput = {
    active: q.active === 'all' ? undefined : q.active === 'true',
    OR: q.q ? [{ name: { contains: q.q, mode: 'insensitive' } }, { taxId: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }] : undefined,
  };
  const [items, total] = await Promise.all([
    prisma.supplier.findMany({ where, orderBy: { name: 'asc' }, ...pageArgs(q), include: { _count: { select: { products: true, partRequests: true } } } }),
    prisma.supplier.count({ where }),
  ]);
  res.json(paged(items, total, q));
});

inventoryRouter.post('/suppliers', requirePermission('suppliers.manage'), async (req, res) => {
  const s = await prisma.supplier.create({ data: body(req, supplierSchema) });
  await audit(req, { action: 'CREAR', entity: 'Supplier', entityId: s.id, summary: s.name });
  res.status(201).json(s);
});

inventoryRouter.get('/suppliers/:id', requirePermission('suppliers.view', 'inventory.view'), async (req, res) => {
  const s = await prisma.supplier.findUnique({
    where: { id: param(req, 'id') },
    include: {
      products: { where: { active: true }, orderBy: { name: 'asc' }, take: 200 },
      movements: { orderBy: { createdAt: 'desc' }, take: 50, include: { product: { select: { code: true, name: true } } } },
      partRequests: { orderBy: { createdAt: 'desc' }, take: 50, include: { ticket: { select: { id: true, number: true } } } },
    },
  });
  if (!s) throw notFound('Proveedor');
  res.json(s);
});

inventoryRouter.patch('/suppliers/:id', requirePermission('suppliers.manage'), async (req, res) => {
  const id = param(req, 'id');
  const data = body(req, supplierSchema.partial());
  const before = await prisma.supplier.findUnique({ where: { id } });
  if (!before) throw notFound('Proveedor');
  const s = await prisma.supplier.update({ where: { id }, data });
  await audit(req, { action: 'MODIFICAR', entity: 'Supplier', entityId: id, summary: s.name, changes: diff(before, data) });
  res.json(s);
});

inventoryRouter.delete('/suppliers/:id', requirePermission('suppliers.manage'), async (req, res) => {
  const id = param(req, 'id');
  const refs = (await prisma.product.count({ where: { supplierId: id } })) + (await prisma.stockMovement.count({ where: { supplierId: id } })) + (await prisma.partRequest.count({ where: { supplierId: id } }));
  if (refs) {
    await prisma.supplier.update({ where: { id }, data: { active: false } });
    return res.json({ ok: true, deactivated: true });
  }
  await prisma.supplier.delete({ where: { id } });
  await audit(req, { action: 'ELIMINAR', entity: 'Supplier', entityId: id });
  res.json({ ok: true, deleted: true });
});
