import { collection, deleteField, doc, DocumentReference, FieldPath, onSnapshot, type Query } from 'firebase/firestore';
import type { Ctx } from './context';
import { plain, stable } from './db';
import type { Writer } from './tx';

/**
 * Índice resumen: una colección de pocos documentos con un mapa `items` {id → resumen}.
 *
 * Los listados, el panel, la búsqueda y los informes se calculan sobre estos resúmenes, así que
 * cargar el sistema cuesta una lectura por fragmento en lugar de una por ticket, cliente o equipo
 * (lo que mantiene el uso dentro del plan gratuito de Firebase). Se mantiene en vivo con onSnapshot,
 * de modo que los cambios de otros usuarios aparecen sin recargar.
 */
export class LiveIndex<T extends { id: string }> {
  private shards = new Map<string, Map<string, T>>();
  private local = new Map<string, { value: T | null; at: number }>();
  private unsub: (() => void) | null = null;
  private readyP: Promise<void> | null = null;

  constructor(
    private ctx: Ctx,
    readonly name: string,
  ) {}

  start(): Promise<void> {
    if (this.readyP) return this.readyP;
    this.readyP = new Promise<void>((resolve, reject) => {
      let first = true;
      this.unsub = onSnapshot(
        collection(this.ctx.db, this.name),
        (snap) => {
          for (const ch of snap.docChanges()) {
            if (ch.type === 'removed') this.shards.delete(ch.doc.id);
            else {
              const items = (plain(ch.doc.data().items ?? {}) as Record<string, T>);
              this.shards.set(ch.doc.id, new Map(Object.entries(items).map(([id, v]) => [id, { ...v, id }])));
            }
          }
          // Los cambios propios ya confirmados por el servidor dejan de necesitar la copia local.
          for (const [id, l] of this.local) {
            if (Date.now() - l.at > 30_000 || stable(this.find(id) ?? null) === stable(l.value)) this.local.delete(id);
          }
          if (first) {
            first = false;
            resolve();
          } else this.ctx.emitChange(this.name);
        },
        (err) => {
          if (first) {
            this.readyP = null;
            reject(err);
          } else console.error(`Índice ${this.name}:`, err);
        },
      );
    });
    return this.readyP;
  }

  stop() {
    this.unsub?.();
    this.unsub = null;
    this.readyP = null;
    this.shards.clear();
    this.local.clear();
  }

  async all(): Promise<T[]> {
    await this.start();
    const out = new Map<string, T>();
    for (const m of this.shards.values()) for (const [id, v] of m) out.set(id, v);
    for (const [id, l] of this.local) {
      if (l.value) out.set(id, l.value);
      else out.delete(id);
    }
    return [...out.values()];
  }

  async get(id: string): Promise<T | undefined> {
    await this.start();
    const l = this.local.get(id);
    if (l) return l.value ?? undefined;
    return this.find(id);
  }

  private find(id: string): T | undefined {
    for (const m of this.shards.values()) {
      const v = m.get(id);
      if (v) return v;
    }
    return undefined;
  }

  /** Escribe (o borra con null) un resumen dentro de una transacción o lote. */
  put(w: Writer, shard: string, id: string, value: T | null) {
    const r = doc(this.ctx.db, this.name, shard);
    const data = { items: { [id]: value === null ? deleteField() : stripId(value) } };
    w.set(r, data, { mergeFields: [new FieldPath('items', id)] });
    // Se refleja en la copia local en cuanto se confirme la escritura.
    w.after.push(() => this.local.set(id, { value: value && { ...value, id }, at: Date.now() }));
  }
}

function stripId<T extends { id: string }>(v: T) {
  const { id: _id, ...rest } = v;
  return rest;
}

/**
 * Consulta mantenida en vivo (avisos del usuario, su perfil…): las pantallas que la refrescan
 * periódicamente leen de memoria y solo los cambios reales consumen lecturas de Firestore.
 */
export class LiveQuery<T extends { id: string }> {
  private rows: T[] = [];
  private unsub: (() => void) | null = null;
  private readyP: Promise<void> | null = null;

  constructor(
    private ctx: Ctx,
    readonly name: string,
    private q: Query | DocumentReference,
  ) {}

  start(): Promise<void> {
    if (this.readyP) return this.readyP;
    this.readyP = new Promise<void>((resolve, reject) => {
      let first = true;
      const onData = (rows: T[]) => {
        this.rows = rows;
        if (first) {
          first = false;
          resolve();
        } else this.ctx.emitChange(this.name);
      };
      const onError = (err: unknown) => {
        if (first) {
          this.readyP = null;
          reject(err);
        } else console.error(`Consulta ${this.name}:`, err);
      };
      this.unsub =
        this.q instanceof DocumentReference
          ? onSnapshot(this.q, (s) => onData(s.exists() ? [plain({ ...(s.data() as T), id: s.id })] : []), onError)
          : onSnapshot(this.q, (s) => onData(s.docs.map((d) => plain({ ...(d.data() as T), id: d.id }))), onError);
    });
    return this.readyP;
  }

  async all(): Promise<T[]> {
    await this.start();
    return this.rows;
  }

  stop() {
    this.unsub?.();
    this.unsub = null;
    this.readyP = null;
    this.rows = [];
  }
}
