import * as Y from 'yjs';
import type { ServerMessage } from '../protocol.ts';
import { decodePresence, encodePresence, type PresenceEntry } from './presence.ts';
import type { DocStore } from './store.ts';

export interface Member {
  readonly identity: Record<string, unknown>;
  send(message: ServerMessage): void;
}

const COMPACT_AFTER_UPDATES = 200;

/**
 * The server's copy of one document.
 *
 * The invariant everything else rests on: nothing leaves this class (no
 * acknowledgement, no broadcast, no sync reply) before it is durable. So
 * "Synced" on any client means the change survives a server crash.
 */
export class Room {
  readonly name: string;
  private readonly doc = new Y.Doc();
  private readonly store: DocStore;
  private readonly onFailure: (error: unknown) => void;
  private readonly members = new Set<Member>();
  private readonly presence = new Map<number, PresenceEntry & { owner: Member }>();

  private queue: { update: Uint8Array; from: Member }[] = [];
  private waiters: (() => void)[] = [];
  private draining = false;
  private idle: Promise<void> = Promise.resolve();
  private storedUpdates = 0;
  private failed = false;

  private constructor(name: string, store: DocStore, onFailure: (error: unknown) => void) {
    this.name = name;
    this.store = store;
    this.onFailure = onFailure;
  }

  static async open(
    name: string,
    store: DocStore,
    onFailure: (error: unknown) => void,
  ): Promise<Room> {
    const room = new Room(name, store, onFailure);
    const { updates } = await store.load(name);
    room.doc.transact(() => {
      for (const update of updates) Y.applyUpdate(room.doc, update);
    });
    room.storedUpdates = updates.length;
    return room;
  }

  get size(): number {
    return this.members.size;
  }

  join(member: Member, stateVector: Uint8Array): void {
    // Computed first: a malformed state vector throws before the member is added.
    const update = Y.encodeStateAsUpdate(this.doc, stateVector);
    const serverVector = Y.encodeStateVector(this.doc);
    if (this.failed) return member.send({ type: 'resync', doc: this.name });
    this.members.add(member);
    this.whenDurable(() => {
      if (!this.members.has(member)) return;
      member.send({ type: 'sync', doc: this.name, update, stateVector: serverVector });
      if (this.presence.size > 0) {
        member.send({
          type: 'awareness',
          doc: this.name,
          update: encodePresence([...this.presence.values()]),
        });
      }
    });
  }

  leave(member: Member): void {
    if (!this.members.delete(member)) return;
    const gone: PresenceEntry[] = [];
    for (const [clientId, entry] of this.presence) {
      if (entry.owner !== member) continue;
      this.presence.delete(clientId);
      gone.push({ clientId, clock: entry.clock + 1, state: null });
    }
    if (gone.length > 0) {
      this.broadcast({ type: 'awareness', doc: this.name, update: encodePresence(gone) }, member);
    }
  }

  receive(member: Member, batchId: number, update: Uint8Array): void {
    if (this.failed || !this.members.has(member)) return;

    // Only what the update actually changed gets stored and forwarded, so
    // duplicates and reconnection echoes cost nothing.
    const changes: Uint8Array[] = [];
    const collect = (change: Uint8Array) => changes.push(change);
    this.doc.on('update', collect);
    try {
      Y.applyUpdate(this.doc, update);
    } finally {
      this.doc.off('update', collect);
    }
    for (const change of changes) this.queue.push({ update: change, from: member });

    if (this.dropPending()) {
      // The update depends on operations we never received. Yjs would hold it in
      // memory, where it is neither visible nor durable: it must not be acked.
      member.send({ type: 'resync', doc: this.name });
      this.flush();
      return;
    }
    // Even when nothing changed we wait: the first copy may still be in flight.
    this.whenDurable(() => member.send({ type: 'ack', doc: this.name, batchId }));
  }

  receivePresence(member: Member, update: Uint8Array): void {
    if (!this.members.has(member)) return;
    const accepted: PresenceEntry[] = [];
    for (const entry of decodePresence(update)) {
      const known = this.presence.get(entry.clientId);
      // A member may only speak for itself.
      if (known && known.owner !== member) continue;
      if (known && entry.clock < known.clock) continue;
      const stamped: PresenceEntry = {
        ...entry,
        // The identity always comes from the session, never from the message.
        state: entry.state && { ...entry.state, user: member.identity },
      };
      if (stamped.state) this.presence.set(entry.clientId, { ...stamped, owner: member });
      else this.presence.delete(entry.clientId);
      accepted.push(stamped);
    }
    if (accepted.length > 0) {
      this.broadcast(
        { type: 'awareness', doc: this.name, update: encodePresence(accepted) },
        member,
      );
    }
  }

  /** Resolves once nothing is waiting to be written. */
  async settle(): Promise<void> {
    while (this.draining) await this.idle;
  }

  /** Merges the stored updates into one. Called when the room goes idle. */
  async close(): Promise<void> {
    await this.settle();
    if (!this.failed && this.storedUpdates > 1) await this.compact();
    this.doc.destroy();
  }

  private dropPending(): boolean {
    const store = this.doc.store;
    if (store.pendingStructs === null && store.pendingDs === null) return false;
    store.pendingStructs = null;
    store.pendingDs = null;
    return true;
  }

  private whenDurable(fn: () => void): void {
    this.waiters.push(fn);
    this.flush();
  }

  private flush(): void {
    if (this.draining || this.failed) return;
    this.draining = true;
    this.idle = this.drain();
  }

  private async drain(): Promise<void> {
    try {
      while (this.queue.length > 0 || this.waiters.length > 0) {
        // Everything that arrived during the previous commit goes into this one.
        const batch = this.queue;
        const waiters = this.waiters;
        this.queue = [];
        this.waiters = [];
        if (batch.length > 0) {
          await this.store.append(
            this.name,
            batch.map((entry) => entry.update),
          );
          this.storedUpdates += batch.length;
          for (const { update, from } of batch) {
            this.broadcast({ type: 'update', doc: this.name, update }, from);
          }
        }
        for (const waiter of waiters) waiter();
        if (this.storedUpdates >= COMPACT_AFTER_UPDATES) await this.compact();
      }
    } catch (error) {
      // Memory is now ahead of storage. Acknowledge nothing and let the owner
      // discard this room, so clients reconcile against what was really stored.
      this.failed = true;
      this.queue = [];
      this.waiters = [];
      this.onFailure(error);
    } finally {
      // Cleared in the same tick as the last queue check, so work queued right
      // after it always starts a new drain.
      this.draining = false;
    }
  }

  private async compact(): Promise<void> {
    // May include changes still in the queue. Storing those early is harmless:
    // applying an update twice has no effect.
    await this.store.compact(this.name, Y.encodeStateAsUpdate(this.doc));
    this.storedUpdates = 1;
  }

  private broadcast(message: ServerMessage, except: Member): void {
    for (const member of this.members) if (member !== except) member.send(message);
  }
}
