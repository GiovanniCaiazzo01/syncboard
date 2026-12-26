import {
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  decodeClientMessage,
  encodeServerMessage,
  type ClientMessage,
  type ErrorCode,
  type ServerMessage,
} from '../protocol.ts';
import { realScheduler, type Scheduler } from '../scheduler.ts';
import { Room, type Member } from './room.ts';
import type { DocStore } from './store.ts';

/** One network connection, however it is implemented. */
export interface Connection {
  send(data: Uint8Array): void;
  close(): void;
}

export interface SessionInfo {
  userId: string;
  /** Identifies the sign-in behind this connection, see `endSessions`. */
  key?: string;
  /** Shown to collaborators. Stamped on presence by the server. */
  identity: Record<string, unknown>;
}

export interface SyncServerOptions {
  store: DocStore;
  schemaVersion: number;
  /** Decides whether a user may open a document. */
  authorize(userId: string, doc: string): Promise<'ok' | 'forbidden' | 'limit_reached'>;
  scheduler?: Scheduler;
  onError?(error: unknown): void;
  /** How long an empty room stays in memory. */
  idleMs?: number;
  rateLimit?: { messagesPerSecond: number; burst: number };
}

const MAX_SUBSCRIPTIONS = 600;

export class SyncServer {
  private readonly options: SyncServerOptions;
  private readonly scheduler: Scheduler;
  private readonly rooms = new Map<string, Promise<Room>>();
  /** Rooms being compacted. Reopening one waits, so a document never has two writers. */
  private readonly closing = new Map<string, Promise<void>>();
  private readonly idleTimers = new Map<string, () => void>();
  private readonly sessions = new Set<Session>();
  private nextSession = 1;

  constructor(options: SyncServerOptions) {
    this.options = options;
    this.scheduler = options.scheduler ?? realScheduler;
  }

  connect(connection: Connection, info: SessionInfo): Session {
    const session = new Session(
      this,
      connection,
      info,
      String(this.nextSession++),
      this.options,
      this.scheduler,
    );
    this.sessions.add(session);
    return session;
  }

  /** Ends matching subscriptions at once, for one user or (`null`) for everybody. */
  revoke(userId: string | null, matches: (doc: string) => boolean): void {
    for (const session of this.sessions) {
      if (userId === null || session.userId === userId) session.revoke(matches);
    }
  }

  /** Closes every connection that belongs to one sign-in, e.g. after signing out. */
  endSessions(key: string): void {
    for (const session of [...this.sessions]) {
      if (session.key === key) session.expire();
    }
  }

  /** Stops accepting work and waits until everything received is stored. */
  async shutdown(): Promise<void> {
    for (const session of [...this.sessions]) session.disconnect();
    for (const cancel of this.idleTimers.values()) cancel();
    this.idleTimers.clear();
    const rooms = [...this.rooms.values()];
    this.rooms.clear();
    await Promise.allSettled([
      ...rooms.map(async (room) => (await room).close()),
      ...this.closing.values(),
    ]);
  }

  stats(): { rooms: number; sessions: number } {
    return { rooms: this.rooms.size, sessions: this.sessions.size };
  }

  /** @internal */
  forget(session: Session): void {
    this.sessions.delete(session);
  }

  /** @internal */
  room(name: string): Promise<Room> {
    this.idleTimers.get(name)?.();
    this.idleTimers.delete(name);
    let room = this.rooms.get(name);
    if (!room) {
      const opened: Promise<Room> = (this.closing.get(name) ?? Promise.resolve()).then(() =>
        Room.open(name, this.options.store, (error) => {
          this.options.onError?.(error);
          this.discard(name, opened);
        }),
      );
      room = opened;
      this.rooms.set(name, opened);
      opened.catch(() => {
        if (this.rooms.get(name) === opened) this.rooms.delete(name);
      });
    }
    return room;
  }

  /** @internal */
  releaseIfEmpty(name: string, room: Room): void {
    if (room.size > 0 || this.idleTimers.has(name)) return;
    this.idleTimers.set(
      name,
      this.scheduler.after(this.options.idleMs ?? 30_000, () => {
        this.idleTimers.delete(name);
        this.unload(name, room);
      }),
    );
  }

  private unload(name: string, room: Room): void {
    if (room.size > 0) return;
    this.rooms.delete(name);
    const closed = room
      .close()
      .catch((error: unknown) => this.options.onError?.(error))
      .then(() => {
        if (this.closing.get(name) === closed) this.closing.delete(name);
      });
    this.closing.set(name, closed);
  }

  private discard(name: string, failed: Promise<Room>): void {
    if (this.rooms.get(name) === failed) this.rooms.delete(name);
    for (const session of this.sessions) session.roomFailed(name);
  }
}

export class Session implements Member {
  readonly userId: string;
  readonly key: string | undefined;
  readonly identity: Record<string, unknown>;
  private readonly server: SyncServer;
  private readonly connection: Connection;
  private readonly options: SyncServerOptions;
  private readonly scheduler: Scheduler;
  private readonly id: string;
  private readonly rooms = new Map<string, Room>();
  private greeted = false;
  private closed = false;
  /** Messages are handled strictly in order, although subscribing is asynchronous. */
  private tail: Promise<void> = Promise.resolve();
  private tokens: number;
  private refilledAt: number;

  constructor(
    server: SyncServer,
    connection: Connection,
    info: SessionInfo,
    id: string,
    options: SyncServerOptions,
    scheduler: Scheduler,
  ) {
    this.server = server;
    this.connection = connection;
    this.userId = info.userId;
    this.key = info.key;
    this.identity = info.identity;
    this.id = id;
    this.options = options;
    this.scheduler = scheduler;
    this.tokens = options.rateLimit?.burst ?? Infinity;
    this.refilledAt = scheduler.now();
  }

  send(message: ServerMessage): void {
    if (!this.closed) this.connection.send(encodeServerMessage(message));
  }

  receive(data: Uint8Array): void {
    if (this.closed) return;
    if (data.byteLength > MAX_MESSAGE_BYTES) return this.fail('too_large');
    if (!this.takeToken()) return this.fail('rate_limited');
    this.tail = this.tail.then(async () => {
      if (this.closed) return;
      let message: ClientMessage;
      try {
        message = decodeClientMessage(data);
      } catch {
        return this.fail('bad_message');
      }
      try {
        await this.handle(message);
      } catch (error) {
        this.options.onError?.(error);
        this.fail('bad_message');
      }
    });
  }

  /** The connection is gone, for whatever reason. */
  disconnect(): void {
    if (this.closed) return;
    this.closed = true;
    this.server.forget(this);
    for (const [name, room] of this.rooms) {
      room.leave(this);
      this.server.releaseIfEmpty(name, room);
    }
    this.rooms.clear();
    this.connection.close();
  }

  expire(): void {
    this.fail('unauthenticated');
  }

  revoke(matches: (doc: string) => boolean): void {
    for (const name of [...this.rooms.keys()]) {
      if (!matches(name)) continue;
      this.unsubscribe(name);
      this.send({ type: 'error', doc: name, code: 'forbidden' });
    }
  }

  roomFailed(name: string): void {
    if (this.rooms.delete(name)) this.send({ type: 'resync', doc: name });
  }

  private async handle(message: ClientMessage): Promise<void> {
    if (message.type === 'hello') {
      if (
        message.protocolVersion !== PROTOCOL_VERSION ||
        message.schemaVersion !== this.options.schemaVersion
      ) {
        return this.fail('version_mismatch');
      }
      this.greeted = true;
      return this.send({ type: 'welcome', sessionId: this.id });
    }
    if (!this.greeted) return this.fail('bad_message');

    switch (message.type) {
      case 'ping':
        return this.send({ type: 'pong' });
      case 'subscribe':
        return this.subscribe(message.doc, message.stateVector);
      case 'unsubscribe':
        return this.unsubscribe(message.doc);
      // Updates for a document we are not in are possible right after a
      // revocation or a failed room, so they are ignored: never acknowledged.
      case 'update':
        return this.rooms.get(message.doc)?.receive(this, message.batchId, message.update);
      case 'awareness':
        return this.rooms.get(message.doc)?.receivePresence(this, message.update);
    }
  }

  private async subscribe(name: string, stateVector: Uint8Array): Promise<void> {
    if (!this.rooms.has(name) && this.rooms.size >= MAX_SUBSCRIPTIONS) {
      return this.send({ type: 'error', doc: name, code: 'limit_reached' });
    }
    const verdict = await this.options.authorize(this.userId, name);
    if (verdict !== 'ok') return this.send({ type: 'error', doc: name, code: verdict });

    let room: Room;
    try {
      room = await this.server.room(name);
    } catch (error) {
      this.options.onError?.(error);
      return this.send({ type: 'error', doc: name, code: 'unavailable' });
    }
    if (this.closed) return this.server.releaseIfEmpty(name, room);
    this.rooms.set(name, room);
    room.join(this, stateVector);
  }

  private unsubscribe(name: string): void {
    const room = this.rooms.get(name);
    if (!room) return;
    this.rooms.delete(name);
    room.leave(this);
    this.server.releaseIfEmpty(name, room);
  }

  private fail(code: ErrorCode): void {
    this.send({ type: 'error', doc: null, code });
    this.disconnect();
  }

  private takeToken(): boolean {
    const limit = this.options.rateLimit;
    if (!limit) return true;
    const now = this.scheduler.now();
    this.tokens = Math.min(
      limit.burst,
      this.tokens + ((now - this.refilledAt) / 1000) * limit.messagesPerSecond,
    );
    this.refilledAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}
