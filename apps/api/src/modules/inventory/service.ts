import { conflict, notFound } from '../../lib/errors.js';
import { prisma, type Tx } from '../../lib/prisma.js';
import { notifyRoles } from '../notifications/service.js';
import type { StockMovementType } from '../../generated/prisma/enums.js';

interface MoveInput {
  productId: string;
  type: StockMovementType;
  /** Variación de stock con signo (+ entrada, − salida). */
  quantity: number;
  unitCost?: number | null;
  reason?: string | null;
  documentRef?: string | null;
  ticketId?: string | null;
  supplierId?: string | null;
  serials?: string[];
  userId: string;
}

/**
 * Registra un movimiento de stock bloqueando la fila del producto (SELECT ... FOR UPDATE),
 * de modo que dos consumos simultáneos no dejen el stock en negativo.
 */
export async function moveStock(tx: Tx, input: MoveInput) {
  const rows = await tx.$queryRaw<{ id: string; stock: number; minStock: number; name: string }[]>`
    SELECT "id", "stock", "minStock", "name" FROM "Product" WHERE "id" = ${input.productId} FOR UPDATE`;
  const product = rows[0];
  if (!product) throw notFound('Producto');
  const newStock = product.stock + input.quantity;
  if (newStock < 0) throw conflict(`Stock insuficiente de "${product.name}" (disponible: ${product.stock})`);
  await tx.product.update({
    where: { id: input.productId },
    data: {
      stock: newStock,
      ...(newStock > product.minStock ? { lowStockNotifiedAt: null } : {}),
      ...(input.type === 'ENTRADA' && input.unitCost ? { purchasePrice: input.unitCost } : {}),
    },
  });
  return tx.stockMovement.create({
    data: {
      productId: input.productId,
      type: input.type,
      quantity: input.quantity,
      stockAfter: newStock,
      unitCost: input.unitCost ?? null,
      reason: input.reason ?? null,
      documentRef: input.documentRef ?? null,
      ticketId: input.ticketId ?? null,
      supplierId: input.supplierId ?? null,
      serials: input.serials ?? [],
      userId: input.userId,
    },
  });
}

/** Aviso (una sola vez) cuando un producto alcanza el stock mínimo. */
export async function checkLowStock(productIds: string[]) {
  for (const id of new Set(productIds)) {
    const p = await prisma.product.findUnique({ where: { id } });
    if (!p || p.minStock <= 0 || p.stock > p.minStock || p.lowStockNotifiedAt) continue;
    await prisma.product.update({ where: { id }, data: { lowStockNotifiedAt: new Date() } });
    await notifyRoles(['ADMIN', 'RESPONSABLE_TECNICO'], 'Stock mínimo alcanzado', `${p.code} · ${p.name}: quedan ${p.stock} uds. (mínimo ${p.minStock})`, `/inventario/productos/${p.id}`);
  }
}
