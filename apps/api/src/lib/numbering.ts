import type { Tx } from './prisma.js';

/**
 * Incrementa un contador de forma atómica dentro de la transacción en curso.
 * El bloqueo de fila se mantiene hasta el commit, por lo que dos peticiones simultáneas
 * nunca obtienen el mismo número y un rollback no deja huecos.
 */
export async function nextSequence(tx: Tx, key: string): Promise<number> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "Counter" ("key", "value") VALUES (${key}, 1)
    ON CONFLICT ("key") DO UPDATE SET "value" = "Counter"."value" + 1
    RETURNING "value"`;
  return Number(rows[0]!.value);
}

const pad = (n: number, len: number) => String(n).padStart(len, '0');

export async function nextTicketNumber(tx: Tx, date = new Date()) {
  const year = date.getFullYear();
  return `SAT-${year}-${pad(await nextSequence(tx, `TICKET-${year}`), 5)}`;
}

export async function nextQuoteNumber(tx: Tx, date = new Date()) {
  const year = date.getFullYear();
  return `PRE-${year}-${pad(await nextSequence(tx, `QUOTE-${year}`), 5)}`;
}

export async function nextClientCode(tx: Tx) {
  return `CLI-${pad(await nextSequence(tx, 'CLIENT'), 6)}`;
}

export async function nextProductCode(tx: Tx) {
  return `ART-${pad(await nextSequence(tx, 'PRODUCT'), 5)}`;
}

/** Numeración de facturas: serie + año + correlativo (p. ej. F2026-00001). */
export async function nextInvoiceNumber(tx: Tx, series: string, date: Date) {
  const year = date.getFullYear();
  return `${series}${year}-${pad(await nextSequence(tx, `INVOICE-${series}-${year}`), 5)}`;
}
