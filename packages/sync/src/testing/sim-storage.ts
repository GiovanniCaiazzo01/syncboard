import type { LocalStore } from '../client/local-store.ts';
import type { Scheduler } from '../scheduler.ts';
import type { DocStore } from '../server/store.ts';

/**
 * A disk: writes take time, and `crash` loses the ones that have not completed.
 * Operations complete in the order they were issued, as in IndexedDB.
 * Callers from before a crash never hear back, like a killed process.
 */
class SimDisk {
  private readonly scheduler: Scheduler;
  private epoch = 0;
  private busyUntil = 0;
  failNextWrites = 0;

  constructor(scheduler: Scheduler) {
    this.scheduler = scheduler;
  }

  run<T>(kind: 'read' | 'write', action: () => T): Promise<T> {
    const epoch = this.epoch;
    return new Promise((resolve, reject) => {
      const now = this.scheduler.now();
      this.busyUntil = Math.max(now, this.busyUntil) + 1 + this.scheduler.random() * 20;
      this.scheduler.after(this.busyUntil - now, () => {
        if (epoch !== this.epoch) return;
        if (kind === 'write' && this.failNextWrites > 0) {
          this.failNextWrites -= 1;
          reject(new Error('Simulated disk failure'));
          return;
        }
        const result = action();
        // Sometimes the write lands but the process dies before it is told.
        this.scheduler.after(this.scheduler.random() * 5, () => {
          if (epoch === this.epoch) resolve(result);
        });
      });
    });
  }

  crash(): void {
    this.epoch += 1;
    this.busyUntil = 0;
  }
}

export class SimDocStore implements DocStore {
  readonly rows = new Map<string, Uint8Array[]>();
  readonly disk: SimDisk;

  constructor(scheduler: Scheduler) {
    this.disk = new SimDisk(scheduler);
  }

  load(doc: string) {
    return this.disk.run('read', () => ({ updates: [...(this.rows.get(doc) ?? [])] }));
  }

  append(doc: string, updates: Uint8Array[]) {
    return this.disk.run('write', () => {
      this.rows.set(doc, [...(this.rows.get(doc) ?? []), ...updates]);
    });
  }

  compact(doc: string, state: Uint8Array) {
    return this.disk.run('write', () => {
      this.rows.set(doc, [state]);
    });
  }
}

export class SimLocalStore implements LocalStore {
  readonly rows = new Map<string, Uint8Array[]>();
  readonly unsynced = new Set<string>();
  readonly disk: SimDisk;

  constructor(scheduler: Scheduler) {
    this.disk = new SimDisk(scheduler);
  }

  load(doc: string) {
    return this.disk.run('read', () => ({
      updates: [...(this.rows.get(doc) ?? [])],
      unsynced: this.unsynced.has(doc),
    }));
  }

  append(doc: string, updates: Uint8Array[], options: { unsynced: boolean }) {
    return this.disk.run('write', () => {
      this.rows.set(doc, [...(this.rows.get(doc) ?? []), ...updates]);
      if (options.unsynced) this.unsynced.add(doc);
    });
  }

  markSynced(doc: string) {
    return this.disk.run('write', () => void this.unsynced.delete(doc));
  }

  remove(doc: string) {
    return this.disk.run('write', () => {
      this.rows.delete(doc);
      this.unsynced.delete(doc);
    });
  }

  close() {}
}
