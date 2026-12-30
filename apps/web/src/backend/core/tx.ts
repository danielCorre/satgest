import { runTransaction, writeBatch, type DocumentReference, type SetOptions, type Transaction, type WriteBatch } from 'firebase/firestore';
import type { Ctx } from './context';
import { fromFirebase } from './errors';

/** Escritor común a transacciones y lotes, con acciones a ejecutar tras confirmar. */
export interface Writer {
  set(ref: DocumentReference, data: object, opts?: SetOptions): unknown;
  update(ref: DocumentReference, data: Record<string, unknown>): unknown;
  delete(ref: DocumentReference): unknown;
  after: (() => void)[];
}

export interface Tx extends Writer {
  tx: Transaction;
  get: Transaction['get'];
}

/**
 * Ejecuta una transacción con reintentos automáticos. Las escrituras se acumulan y se
 * aplican al final, porque Firestore exige hacer todas las lecturas antes que cualquier
 * escritura (así los módulos pueden leer y escribir en el orden natural).
 */
export async function transact<R>(ctx: Ctx, fn: (t: Tx) => Promise<R>): Promise<R> {
  let after: (() => void)[] = [];
  try {
    const result = await runTransaction(ctx.db, async (tx) => {
      after = [];
      const ops: (() => void)[] = [];
      const t: Tx = {
        tx,
        get: tx.get.bind(tx),
        set: (r, d, o) => void ops.push(() => (o ? tx.set(r, d, o) : tx.set(r, d))),
        update: (r, d) => void ops.push(() => tx.update(r, d)),
        delete: (r) => void ops.push(() => tx.delete(r)),
        after,
      };
      const res = await fn(t);
      for (const op of ops) op();
      return res;
    });
    for (const a of after) a();
    return result;
  } catch (e) {
    throw fromFirebase(e);
  }
}

/** Lote de escrituras sin lecturas (más barato que una transacción). */
export async function batched<R>(ctx: Ctx, fn: (w: Writer) => R | Promise<R>): Promise<R> {
  const b: WriteBatch = writeBatch(ctx.db);
  const w: Writer = {
    set: (r, d, o) => (o ? b.set(r, d, o) : b.set(r, d)),
    update: (r, d) => b.update(r, d),
    delete: (r) => b.delete(r),
    after: [],
  };
  const result = await fn(w);
  try {
    await b.commit();
  } catch (e) {
    throw fromFirebase(e);
  }
  for (const a of w.after) a();
  return result;
}
