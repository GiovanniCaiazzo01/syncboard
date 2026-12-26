import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import * as Y from 'yjs';
import type { ClientMessage, ServerMessage } from '../protocol.ts';
import type { Scheduler } from '../scheduler.ts';
import type { LocalStore, PeerChannel } from './local-store.ts';
import type { SyncErrorCode } from './status.ts';

/** Transaction origins of changes that did not start in this replica. */
export const REMOTE_ORIGIN = Symbol('syncboard.remote');
export const STORAGE_ORIGIN = Symbol('syncboard.storage');
export const PEER_ORIGIN = Symbol('syncboard.peer');

const SEND_DELAY_MS = 25;
const PRESENCE_DELAY_MS = 50;

export interface ReplicaHost {
  store: LocalStore;
  channel: PeerChannel | null;
  scheduler: Scheduler;
  /** Overrides Yjs' random client id. Only for reproducible tests: ids must never be reused. */
  clientId: (() => number) | null;
  send(message: ClientMessage): void;
  changed(): void;
  storageFailed(error: unknown): void;
}

/**
 * One document on this device: edits apply immediately, then travel to
 * IndexedDB and to the server independently of each other.
 */
export class Replica {
  readonly name: string;
  readonly doc = new Y.Doc();
  readonly awareness: Awareness;
  /** Resolves when the content stored on this device has been loaded. */
  readonly ready: Promise<void>;

  private readonly host: ReplicaHost;
  private destroyed = false;
  private online = false;
  private caughtUpValue = false;
  private errorValue: SyncErrorCode | null = null;

  // Local persistence
  private toStore: { update: Uint8Array; unsynced: boolean }[] = [];
  private storing = false;
  private storageBroken = false;

  // Server synchronization
  private toSend: Uint8Array[] = [];
  private cancelSend: (() => void) | null = null;
  private nextBatch = 1;
  private readonly inFlight = new Set<number>();
  /** Set while changes exist that no completed acknowledgement covers. */
  private dirty = false;
  private cancelPresence: (() => void) | null = null;

  constructor(name: string, host: ReplicaHost) {
    this.name = name;
    this.host = host;
    if (host.clientId) this.doc.clientID = host.clientId();
    this.awareness = new Awareness(this.doc);
    this.doc.on('update', this.onUpdate);
    this.awareness.on('update', this.onAwareness);
    this.ready = this.load();
  }

  get unsaved(): boolean {
    return this.storing || this.toStore.length > 0;
  }

  get unsynced(): boolean {
    // An unacknowledged batch counts even if we believe we are clean: the
    // server may have lost data (a restored backup) that this device still has.
    return this.dirty || this.inFlight.size > 0;
  }

  get caughtUp(): boolean {
    return this.caughtUpValue;
  }

  get error(): SyncErrorCode | null {
    return this.storageBroken ? 'storage_failed' : this.errorValue;
  }

  get pendingBatches(): number {
    return this.inFlight.size + (this.toSend.length > 0 ? 1 : 0);
  }

  /** Called on every new connection, once the server has accepted it. */
  connected(): void {
    this.online = true;
    this.errorValue = null;
    void this.ready.then(() => this.subscribe());
  }

  disconnected(): void {
    this.online = false;
    this.resetSession();
    // Remote carets are meaningless without a connection.
    const others = [...this.awareness.getStates().keys()].filter((id) => id !== this.doc.clientID);
    for (const id of others) {
      this.awareness.states.delete(id);
      this.awareness.meta.delete(id);
    }
    if (others.length > 0) {
      const change = { added: [], updated: [], removed: others };
      this.awareness.emit('change', [change, REMOTE_ORIGIN]);
    }
    this.host.changed();
  }

  receive(message: Extract<ServerMessage, { doc: string | null }>): void {
    if (this.destroyed) return;
    switch (message.type) {
      case 'sync': {
        Y.applyUpdate(this.doc, message.update, REMOTE_ORIGIN);
        this.caughtUpValue = true;
        // Everything the server lacks, including deletions. Those never show up
        // in a state vector, so this is sent even when the vectors are equal.
        this.toSend = [];
        this.sendBatch(Y.encodeStateAsUpdate(this.doc, message.stateVector));
        this.schedulePresence();
        break;
      }
      case 'update':
        Y.applyUpdate(this.doc, message.update, REMOTE_ORIGIN);
        break;
      case 'ack':
        // After a reconnect, acks can only refer to batches of this session.
        if (this.inFlight.delete(message.batchId)) this.checkSynced();
        break;
      case 'resync':
        this.resetSession();
        this.subscribe();
        break;
      case 'awareness':
        applyAwarenessUpdate(this.awareness, message.update, REMOTE_ORIGIN);
        break;
      case 'error':
        this.errorValue = message.code;
        this.resetSession();
        break;
    }
    this.host.changed();
  }

  /** A change made in another tab of this browser. */
  receiveFromPeer(update: Uint8Array): void {
    void this.ready.then(() => {
      if (!this.destroyed) Y.applyUpdate(this.doc, update, PEER_ORIGIN);
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.online) {
      this.flushSend();
      this.host.send({ type: 'unsubscribe', doc: this.name });
    }
    this.cancelSend?.();
    this.cancelPresence?.();
    this.awareness.destroy();
    this.doc.off('update', this.onUpdate);
    this.doc.destroy();
  }

  private async load(): Promise<void> {
    try {
      const { updates, unsynced } = await this.host.store.load(this.name);
      if (this.destroyed) return;
      if (unsynced) this.dirty = true;
      this.doc.transact(() => {
        for (const update of updates) Y.applyUpdate(this.doc, update, STORAGE_ORIGIN);
      }, STORAGE_ORIGIN);
    } catch (error) {
      // Keep working from memory and the server, but say so.
      this.storageFailed(error);
    }
    this.host.changed();
  }

  private subscribe(): void {
    if (!this.online || this.destroyed) return;
    this.host.send({
      type: 'subscribe',
      doc: this.name,
      stateVector: Y.encodeStateVector(this.doc),
    });
  }

  private resetSession(): void {
    this.caughtUpValue = false;
    this.inFlight.clear();
    // Not lost: the reply to the next sync message contains them.
    this.toSend = [];
    this.cancelSend?.();
    this.cancelSend = null;
  }

  private readonly onUpdate = (update: Uint8Array, origin: unknown): void => {
    if (origin === STORAGE_ORIGIN) return;
    const local = origin !== REMOTE_ORIGIN;

    // The tab that made a peer change has stored it already.
    if (origin !== PEER_ORIGIN) {
      this.toStore.push({ update, unsynced: local });
      void this.flushStore();
    }
    // Peer changes are sent as well: the other tab may have been closed before
    // it could. If it was not, the server ignores the duplicate.
    if (local) {
      this.dirty = true;
      if (this.caughtUpValue) {
        this.toSend.push(update);
        this.cancelSend ??= this.host.scheduler.after(SEND_DELAY_MS, () => this.flushSend());
      }
    }
    this.host.changed();
  };

  private async flushStore(): Promise<void> {
    if (this.storing || this.storageBroken) return;
    this.storing = true;
    try {
      await this.ready;
      while (this.toStore.length > 0) {
        const batch = this.toStore;
        this.toStore = [];
        const unsynced = batch.some((entry) => entry.unsynced);
        await this.host.store.append(
          this.name,
          batch.map((entry) => entry.update),
          { unsynced },
        );
        for (const entry of batch) {
          if (entry.unsynced) this.host.channel?.post({ doc: this.name, update: entry.update });
        }
      }
    } catch (error) {
      this.storageFailed(error);
    } finally {
      this.storing = false;
    }
    this.checkSynced();
    this.host.changed();
  }

  private storageFailed(error: unknown): void {
    this.storageBroken = true;
    this.toStore = [];
    this.host.storageFailed(error);
  }

  private flushSend(): void {
    this.cancelSend?.();
    this.cancelSend = null;
    if (this.toSend.length === 0 || !this.caughtUpValue) return;
    const updates = this.toSend;
    this.toSend = [];
    this.sendBatch(updates.length === 1 ? updates[0]! : Y.mergeUpdates(updates));
    this.host.changed();
  }

  private sendBatch(update: Uint8Array): void {
    const batchId = this.nextBatch++;
    this.inFlight.add(batchId);
    this.host.send({ type: 'update', doc: this.name, batchId, update });
  }

  private checkSynced(): void {
    if (!this.dirty || !this.caughtUpValue) return;
    if (this.inFlight.size > 0 || this.toSend.length > 0) return;
    // Clearing the marker while a write is queued could race with that write
    // setting it. flushStore() checks again when it is done.
    if (this.unsaved) return;
    this.dirty = false;
    if (!this.storageBroken) {
      this.host.store.markSynced(this.name).catch((error: unknown) => this.storageFailed(error));
    }
  }

  private readonly onAwareness = (_change: unknown, origin: unknown): void => {
    if (origin !== REMOTE_ORIGIN) this.schedulePresence();
  };

  private schedulePresence(): void {
    if (!this.caughtUpValue || this.destroyed) return;
    this.cancelPresence ??= this.host.scheduler.after(PRESENCE_DELAY_MS, () => {
      this.cancelPresence = null;
      if (!this.caughtUpValue || this.awareness.getLocalState() === null) return;
      this.host.send({
        type: 'awareness',
        doc: this.name,
        update: encodeAwarenessUpdate(this.awareness, [this.doc.clientID]),
      });
    });
  }
}
