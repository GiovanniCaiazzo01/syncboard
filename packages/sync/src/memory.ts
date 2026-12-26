import type { Connect } from './client/transport.ts';
import type { LocalStore } from './client/local-store.ts';
import { realScheduler, type Scheduler } from './scheduler.ts';
import type { DocStore } from './server/store.ts';
import type { Session, SessionInfo, SyncServer } from './server/sync-server.ts';

/** Keeps nothing after a reload. For the demo, and when IndexedDB is unavailable. */
export class MemoryLocalStore implements LocalStore {
  private readonly updates = new Map<string, Uint8Array[]>();
  private readonly unsynced = new Set<string>();

  async load(doc: string) {
    return { updates: [...(this.updates.get(doc) ?? [])], unsynced: this.unsynced.has(doc) };
  }

  async append(doc: string, updates: Uint8Array[], options: { unsynced: boolean }) {
    this.updates.set(doc, [...(this.updates.get(doc) ?? []), ...updates]);
    if (options.unsynced) this.unsynced.add(doc);
  }

  async markSynced(doc: string) {
    this.unsynced.delete(doc);
  }

  async remove(doc: string) {
    this.updates.delete(doc);
    this.unsynced.delete(doc);
  }

  close() {}
}

/** A server disk in memory. It outlives the servers that write to it. */
export class MemoryDocStore implements DocStore {
  commits = 0;
  private epoch = 0;
  private readonly rows = new Map<string, Uint8Array[]>();
  private readonly commitMs: number;

  constructor(commitMs = 0) {
    this.commitMs = commitMs;
  }

  async load(doc: string) {
    return { updates: [...(this.rows.get(doc) ?? [])] };
  }

  async append(doc: string, updates: Uint8Array[]) {
    await this.commit();
    this.rows.set(doc, [...(this.rows.get(doc) ?? []), ...updates]);
  }

  async compact(doc: string, state: Uint8Array) {
    await this.commit();
    this.rows.set(doc, [state]);
  }

  /** Content that is there before any server starts. */
  seed(doc: string, state: Uint8Array): void {
    this.rows.set(doc, [state]);
  }

  /** Loses every write in progress. Whoever waits for one never hears back, like after a kill. */
  crash(): void {
    this.epoch += 1;
  }

  private async commit() {
    const epoch = this.epoch;
    await new Promise<void>((resolve) => {
      setTimeout(() => epoch === this.epoch && resolve(), this.commitMs);
    });
    this.commits += 1;
  }
}

/** Connects a client to a server in the same process. `getServer` returning null means it is down. */
export function loopbackTransport(
  getServer: () => SyncServer | null,
  info: SessionInfo,
  options: { latencyMs: number; scheduler?: Scheduler },
): Connect {
  const { latencyMs, scheduler = realScheduler } = options;
  return (handlers) => {
    let open = true;
    let session: Session | null = null;
    const close = () => {
      if (!open) return;
      open = false;
      session?.disconnect();
      handlers.onClose();
    };
    const later = (fn: () => void) => void scheduler.after(latencyMs, () => open && fn());
    later(() => {
      const server = getServer();
      if (!server) return close();
      session = server.connect(
        { send: (data) => later(() => handlers.onMessage(data)), close: () => later(close) },
        info,
      );
      handlers.onOpen();
    });
    return { send: (data) => later(() => session?.receive(data)), close };
  };
}
