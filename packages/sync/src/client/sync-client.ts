import {
  PROTOCOL_VERSION,
  decodeServerMessage,
  encodeClientMessage,
  type ClientMessage,
  type ErrorCode,
  type ServerMessage,
} from '../protocol.ts';
import { realScheduler, type Scheduler } from '../scheduler.ts';
import type { LocalStore, PeerChannel } from './local-store.ts';
import { Replica } from './replica.ts';
import { deriveStatus, type ConnectionState, type SyncFacts, type SyncStatus } from './status.ts';
import type { Connect, Transport } from './transport.ts';

/** Retrying cannot fix these: the user has to sign in again or load a new version. */
const FATAL: ReadonlySet<ErrorCode> = new Set(['unauthenticated', 'version_mismatch', 'too_large']);

const PING_INTERVAL_MS = 15_000;
const PONG_TIMEOUT_MS = 10_000;
const CONNECT_TIMEOUT_MS = 10_000;
const BACKOFF_MIN_MS = 500;
const BACKOFF_MAX_MS = 20_000;
const EVENT_LIMIT = 200;

export interface SyncEvent {
  id: number;
  at: number;
  direction: 'in' | 'out' | 'local';
  type: string;
  doc: string | null;
  bytes: number;
}

export interface SyncSnapshot extends SyncFacts {
  status: SyncStatus;
  pendingBatches: number;
  bytesIn: number;
  bytesOut: number;
  reconnects: number;
  events: readonly SyncEvent[];
}

export interface SyncClientOptions {
  connect: Connect;
  store: LocalStore;
  schemaVersion: number;
  channel?: PeerChannel | null;
  scheduler?: Scheduler;
  onStorageError?(error: unknown): void;
  /** Only for reproducible tests. */
  clientId?: () => number;
}

export class SyncClient {
  private readonly options: SyncClientOptions;
  private readonly scheduler: Scheduler;
  private readonly replicas = new Map<string, { replica: Replica; users: number }>();
  private readonly listeners = new Set<() => void>();
  private readonly unsubscribeChannel: () => void;

  private transport: Transport | null = null;
  private connection: ConnectionState = 'offline';
  private fatal: ErrorCode | null = null;
  private wanted = false;
  private attempts = 0;
  private opened = 0;
  private cancelTimer: (() => void) | null = null;
  private cancelRetry: (() => void) | null = null;

  private bytesIn = 0;
  private bytesOut = 0;
  private nextEvent = 1;
  private events: readonly SyncEvent[] = [];
  private snapshot: SyncSnapshot | null = null;

  constructor(options: SyncClientOptions) {
    this.options = options;
    this.scheduler = options.scheduler ?? realScheduler;
    this.unsubscribeChannel =
      options.channel?.subscribe(({ doc, update }) => {
        this.replicas.get(doc)?.replica.receiveFromPeer(update);
      }) ?? (() => {});
  }

  /** Connects, and keeps reconnecting until `disconnect`. */
  connect(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.fatal = null;
    this.attempts = 0;
    this.open();
  }

  disconnect(): void {
    this.wanted = false;
    this.cancelRetry?.();
    this.cancelRetry = null;
    this.transport?.close();
    this.changed();
  }

  /** The network is probably back: skip the rest of the backoff. */
  retryNow(): void {
    if (!this.wanted || this.transport || this.fatal) return;
    this.cancelRetry?.();
    this.cancelRetry = null;
    this.attempts = 0;
    this.open();
  }

  /** Opens a document. Calls are counted; pair each one with `release`. */
  acquire(name: string): Replica {
    let entry = this.replicas.get(name);
    if (!entry) {
      const replica = new Replica(name, {
        store: this.options.store,
        channel: this.options.channel ?? null,
        scheduler: this.scheduler,
        clientId: this.options.clientId ?? null,
        send: (message) => this.send(message),
        changed: () => this.changed(),
        storageFailed: (error) => this.options.onStorageError?.(error),
      });
      entry = { replica, users: 0 };
      this.replicas.set(name, entry);
      if (this.connection === 'online') replica.connected();
      this.changed();
    }
    entry.users += 1;
    return entry.replica;
  }

  release(name: string): void {
    const entry = this.replicas.get(name);
    if (!entry || --entry.users > 0) return;
    this.replicas.delete(name);
    entry.replica.destroy();
    this.changed();
  }

  destroy(): void {
    this.disconnect();
    this.unsubscribeChannel();
    for (const { replica } of this.replicas.values()) replica.destroy();
    this.replicas.clear();
    this.listeners.clear();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Stable between changes, as useSyncExternalStore requires. */
  getSnapshot(): SyncSnapshot {
    if (this.snapshot) return this.snapshot;
    const replicas = [...this.replicas.values()].map((entry) => entry.replica);
    const facts: SyncFacts = {
      connection: this.connection,
      unsaved: replicas.some((r) => r.unsaved),
      unsynced: replicas.some((r) => r.unsynced),
      caughtUp: replicas.every((r) => r.caughtUp),
      error: this.fatal ?? replicas.find((r) => r.error)?.error ?? null,
    };
    this.snapshot = {
      ...facts,
      status: deriveStatus(facts),
      pendingBatches: replicas.reduce((sum, r) => sum + r.pendingBatches, 0),
      bytesIn: this.bytesIn,
      bytesOut: this.bytesOut,
      reconnects: Math.max(0, this.opened - 1),
      events: this.events,
    };
    return this.snapshot;
  }

  private open(): void {
    this.connection = 'connecting';
    this.log('local', 'connecting', null, 0);
    const transport: Transport = this.options.connect({
      onOpen: () => {
        this.send({
          type: 'hello',
          protocolVersion: PROTOCOL_VERSION,
          schemaVersion: this.options.schemaVersion,
        });
      },
      onMessage: (data) => this.receive(data),
      onClose: () => this.onClose(),
    });
    this.transport = transport;
    this.timer(CONNECT_TIMEOUT_MS, () => transport.close());
    this.changed();
  }

  private onClose(): void {
    this.transport = null;
    this.cancelTimer?.();
    this.cancelTimer = null;
    this.connection = 'offline';
    this.log('local', 'disconnected', null, 0);
    for (const { replica } of this.replicas.values()) replica.disconnected();
    if (this.wanted && !this.fatal) {
      // Full jitter, so a restarted server is not hit by everyone at once.
      const ceiling = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** this.attempts++);
      const delay = BACKOFF_MIN_MS / 2 + this.scheduler.random() * ceiling;
      this.cancelRetry = this.scheduler.after(delay, () => {
        this.cancelRetry = null;
        this.open();
      });
    }
    this.changed();
  }

  private send(message: ClientMessage): void {
    if (!this.transport) return;
    const data = encodeClientMessage(message);
    this.bytesOut += data.byteLength;
    this.log('out', message.type, 'doc' in message ? message.doc : null, data.byteLength);
    this.transport.send(data);
  }

  private receive(data: Uint8Array): void {
    let message: ServerMessage;
    try {
      message = decodeServerMessage(data);
    } catch {
      this.transport?.close();
      return;
    }
    this.bytesIn += data.byteLength;
    this.log('in', message.type, 'doc' in message ? message.doc : null, data.byteLength);

    if (message.type === 'welcome') {
      this.connection = 'online';
      this.attempts = 0;
      this.opened += 1;
      for (const { replica } of this.replicas.values()) replica.connected();
    } else if (message.type === 'error' && message.doc === null) {
      if (FATAL.has(message.code)) this.fatal = message.code;
      this.transport?.close();
      return;
    } else if ('doc' in message && message.doc !== null) {
      this.replicas.get(message.doc)?.replica.receive(message);
    }
    if (this.connection === 'online') this.schedulePing();
    this.changed();
  }

  /** Any message proves the connection is alive; silence is probed with a ping. */
  private schedulePing(): void {
    this.timer(PING_INTERVAL_MS, () => {
      this.send({ type: 'ping' });
      this.timer(PONG_TIMEOUT_MS, () => this.transport?.close());
    });
  }

  private timer(ms: number, fn: () => void): void {
    this.cancelTimer?.();
    this.cancelTimer = this.scheduler.after(ms, fn);
  }

  private log(direction: SyncEvent['direction'], type: string, doc: string | null, bytes: number) {
    const event = { id: this.nextEvent++, at: this.scheduler.now(), direction, type, doc, bytes };
    this.events = [...this.events.slice(-(EVENT_LIMIT - 1)), event];
    this.snapshot = null;
  }

  private changed(): void {
    this.snapshot = null;
    for (const listener of this.listeners) listener();
  }
}
