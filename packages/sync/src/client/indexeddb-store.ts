import * as Y from 'yjs';
import type { LocalStore } from './local-store.ts';

const UPDATES = 'updates';
const UNSYNCED = 'unsynced';
const COMPACT_AFTER = 100;

type Row = { doc: string; update: Uint8Array };

/**
 * y-indexeddb does not report when a write is committed, and "Saved locally"
 * must not be shown before that, so this talks to IndexedDB directly.
 */
export class IndexedDbStore implements LocalStore {
  private readonly db: IDBDatabase;
  private readonly session = crypto.randomUUID();
  /** Markers of earlier sessions found by `load`, cleared together with ours. */
  private readonly inherited = new Map<string, IDBValidKey[]>();
  private readonly counts = new Map<string, number>();

  private constructor(db: IDBDatabase) {
    this.db = db;
  }

  static async open(name: string, factory: IDBFactory = indexedDB): Promise<IndexedDbStore> {
    const request = factory.open(name, 1);
    request.onupgradeneeded = () => {
      const updates = request.result.createObjectStore(UPDATES, { autoIncrement: true });
      updates.createIndex('doc', 'doc');
      const unsynced = request.result.createObjectStore(UNSYNCED, { keyPath: ['doc', 'session'] });
      unsynced.createIndex('doc', 'doc');
    };
    const db = await promisify(request);
    // Let a newer version of the app in another tab upgrade the database.
    db.onversionchange = () => db.close();
    return new IndexedDbStore(db);
  }

  async load(doc: string): Promise<{ updates: Uint8Array[]; unsynced: boolean }> {
    const tx = this.db.transaction([UPDATES, UNSYNCED], 'readonly');
    const [rows, markers] = await Promise.all([
      promisify(tx.objectStore(UPDATES).index('doc').getAll(doc) as IDBRequest<Row[]>),
      promisify(tx.objectStore(UNSYNCED).index('doc').getAllKeys(doc)),
    ]);
    this.inherited.set(doc, markers);
    this.counts.set(doc, rows.length);
    return { updates: rows.map((row) => row.update), unsynced: markers.length > 0 };
  }

  async append(doc: string, updates: Uint8Array[], options: { unsynced: boolean }): Promise<void> {
    const tx = this.write([UPDATES, UNSYNCED]);
    const store = tx.objectStore(UPDATES);
    for (const update of updates) store.add({ doc, update });
    // In the same transaction, so there is never an unmarked local change.
    if (options.unsynced) tx.objectStore(UNSYNCED).put({ doc, session: this.session });
    await committed(tx);

    const count = (this.counts.get(doc) ?? 0) + updates.length;
    this.counts.set(doc, count);
    if (count >= COMPACT_AFTER) await this.compact(doc);
  }

  async markSynced(doc: string): Promise<void> {
    const tx = this.write([UNSYNCED]);
    const store = tx.objectStore(UNSYNCED);
    store.delete([doc, this.session]);
    for (const key of this.inherited.get(doc) ?? []) store.delete(key);
    await committed(tx);
    this.inherited.delete(doc);
  }

  async remove(doc: string): Promise<void> {
    const tx = this.write([UPDATES, UNSYNCED]);
    for (const name of [UPDATES, UNSYNCED]) {
      const store = tx.objectStore(name);
      for (const key of await promisify(store.index('doc').getAllKeys(doc))) store.delete(key);
    }
    await committed(tx);
    this.counts.delete(doc);
    this.inherited.delete(doc);
  }

  close(): void {
    this.db.close();
  }

  /** One transaction: another tab's concurrent append lands entirely before or after it. */
  private async compact(doc: string): Promise<void> {
    const tx = this.write([UPDATES]);
    const store = tx.objectStore(UPDATES);
    const index = store.index('doc');
    const [rows, keys] = await Promise.all([
      promisify(index.getAll(doc) as IDBRequest<Row[]>),
      promisify(index.getAllKeys(doc)),
    ]);
    store.add({ doc, update: Y.mergeUpdates(rows.map((row) => row.update)) });
    for (const key of keys) store.delete(key);
    await committed(tx);
    this.counts.set(doc, 1);
  }

  private write(stores: string[]): IDBTransaction {
    // 'strict' asks the browser to flush to disk before reporting success.
    return this.db.transaction(stores, 'readwrite', { durability: 'strict' });
  }
}

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}
