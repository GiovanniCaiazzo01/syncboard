import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  MAX_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  SyncServer,
  decodeServerMessage,
  deriveStatus,
  encodeClientMessage,
  type ClientMessage,
  type DocStore,
  type ServerMessage,
  type SyncFacts,
  type SyncServerOptions,
} from '../src/index.ts';
import { decodePresence, encodePresence } from '../src/server/presence.ts';

class ManualStore implements DocStore {
  rows: Uint8Array[] = [];
  /** While set, appends wait for `release`. */
  gate: Promise<void> | null = null;
  fail = false;
  async load() {
    return { updates: [...this.rows] };
  }
  async append(_doc: string, updates: Uint8Array[]) {
    await this.gate;
    if (this.fail) throw new Error('disk full');
    this.rows.push(...updates);
  }
  async compact(_doc: string, state: Uint8Array) {
    this.rows = [state];
  }
}

const servers: SyncServer[] = [];
afterEach(() => Promise.all(servers.splice(0).map((server) => server.shutdown())));

function setup(options: Partial<SyncServerOptions> = {}) {
  const store = new ManualStore();
  const errors: unknown[] = [];
  const server = new SyncServer({
    store,
    schemaVersion: 1,
    authorize: async () => 'ok',
    onError: (error) => errors.push(error),
    ...options,
  });
  servers.push(server);
  const client = (userId = 'u') => {
    const received: ServerMessage[] = [];
    let closed = false;
    const session = server.connect(
      { send: (data) => received.push(decodeServerMessage(data)), close: () => (closed = true) },
      { userId, identity: { name: userId } },
    );
    return {
      received,
      session,
      types: () => received.map((m) => m.type),
      isClosed: () => closed,
      send: (message: ClientMessage) => session.receive(encodeClientMessage(message)),
      async join() {
        this.send({ type: 'hello', protocolVersion: PROTOCOL_VERSION, schemaVersion: 1 });
        this.send({ type: 'subscribe', doc: 'a', stateVector: EMPTY });
        await tick();
      },
    };
  };
  return { store, server, client, errors };
}

const EMPTY = Y.encodeStateVector(new Y.Doc());
const tick = () => new Promise((resolve) => setImmediate(resolve));
function change(text = 'hi'): Uint8Array {
  const doc = new Y.Doc();
  doc.getText('t').insert(0, text);
  return Y.encodeStateAsUpdate(doc);
}

describe('durability', () => {
  it('neither acknowledges nor broadcasts before the commit', async () => {
    const { store, client } = setup();
    const [a, b] = [client('a'), client('b')];
    await Promise.all([a.join(), b.join()]);
    let release!: () => void;
    store.gate = new Promise((resolve) => (release = resolve));
    a.send({ type: 'update', doc: 'a', batchId: 1, update: change() });
    await tick();
    expect(a.types()).not.toContain('ack');
    expect(b.types()).not.toContain('update');

    // A duplicate of an uncommitted change must not be acknowledged early either,
    // and a newcomer must not see it.
    a.send({ type: 'update', doc: 'a', batchId: 2, update: change('x') });
    const late = client('late');
    await late.join();
    expect(late.types()).toEqual(['welcome']);

    release();
    await tick();
    expect(a.received.filter((m) => m.type === 'ack')).toHaveLength(2);
    expect(b.types()).toContain('update');
    expect(late.types()).toContain('sync');
  });

  it('never acknowledges a failed write, and recovers from what is stored', async () => {
    const { store, client, errors } = setup();
    const a = client();
    await a.join();
    store.fail = true;
    a.send({ type: 'update', doc: 'a', batchId: 1, update: change() });
    await tick();
    expect(a.types()).toEqual(['welcome', 'sync', 'resync']);
    expect(errors).toHaveLength(1);

    store.fail = false;
    a.send({ type: 'subscribe', doc: 'a', stateVector: EMPTY });
    a.send({ type: 'update', doc: 'a', batchId: 2, update: change() });
    await tick();
    expect(a.received.at(-1)).toEqual({ type: 'ack', doc: 'a', batchId: 2 });
    expect(store.rows).toHaveLength(1);
  });

  it('asks for a resync instead of holding an update with missing dependencies', async () => {
    const { store, client } = setup();
    const a = client();
    await a.join();
    const doc = new Y.Doc();
    doc.getText('t').insert(0, 'first');
    const vector = Y.encodeStateVector(doc);
    doc.getText('t').insert(5, 'second');
    a.send({ type: 'update', doc: 'a', batchId: 1, update: Y.encodeStateAsUpdate(doc, vector) });
    await tick();
    expect(a.types().slice(2)).toEqual(['resync']);
    expect(store.rows).toHaveLength(0);
  });

  it('stores nothing for a duplicate', async () => {
    const { store, client } = setup();
    const a = client();
    await a.join();
    const update = change();
    a.send({ type: 'update', doc: 'a', batchId: 1, update });
    a.send({ type: 'update', doc: 'a', batchId: 2, update });
    await tick();
    expect(store.rows).toHaveLength(1);
    expect(a.types().filter((t) => t === 'ack')).toHaveLength(2);
  });
});

describe('access', () => {
  it('rejects unauthorized documents without closing the connection', async () => {
    const { client } = setup({ authorize: async () => 'forbidden' });
    const a = client();
    await a.join();
    a.send({ type: 'update', doc: 'a', batchId: 1, update: change() });
    await tick();
    expect(a.received.slice(1)).toEqual([{ type: 'error', doc: 'a', code: 'forbidden' }]);
    expect(a.isClosed()).toBe(false);
  });

  it('cuts off a revoked member at once', async () => {
    const { server, client } = setup();
    const [a, b] = [client('a'), client('b')];
    await Promise.all([a.join(), b.join()]);
    server.revoke('a', (doc) => doc === 'a');
    b.send({ type: 'update', doc: 'a', batchId: 1, update: change() });
    a.send({ type: 'update', doc: 'a', batchId: 1, update: change('sneaky') });
    await tick();
    expect(a.received.at(-1)).toEqual({ type: 'error', doc: 'a', code: 'forbidden' });
    expect(b.types()).not.toContain('update');
  });

  it('refuses other versions, oversized frames, garbage and floods', async () => {
    const { client } = setup({ rateLimit: { messagesPerSecond: 1, burst: 3 } });
    const cases: [string, (c: ReturnType<typeof client>) => void][] = [
      ['version_mismatch', (c) => c.send({ type: 'hello', protocolVersion: 0, schemaVersion: 1 })],
      ['too_large', (c) => c.session.receive(new Uint8Array(MAX_MESSAGE_BYTES + 1))],
      ['bad_message', (c) => c.session.receive(new Uint8Array([250, 1]))],
      ['bad_message', (c) => c.send({ type: 'subscribe', doc: 'a', stateVector: EMPTY })],
      [
        'rate_limited',
        (c) => {
          for (let i = 0; i < 4; i++) c.session.receive(new Uint8Array([5]));
        },
      ],
    ];
    for (const [code, act] of cases) {
      const c = client();
      act(c);
      await tick();
      expect(c.received.at(-1)).toEqual({ type: 'error', doc: null, code });
      expect(c.isClosed()).toBe(true);
    }
  });

  it('survives a corrupt Yjs update', async () => {
    const { client } = setup();
    const [a, b] = [client('a'), client('b')];
    await Promise.all([a.join(), b.join()]);
    a.send({ type: 'update', doc: 'a', batchId: 1, update: new Uint8Array([9, 9, 9]) });
    await tick();
    expect(a.isClosed()).toBe(true);
    b.send({ type: 'update', doc: 'a', batchId: 1, update: change() });
    await tick();
    expect(b.received.at(-1)?.type).toBe('ack');
  });
});

describe('presence', () => {
  const state = (clientId: number, clock: number, value: Record<string, unknown> | null) =>
    encodePresence([{ clientId, clock, state: value }]);

  it('stamps the identity, blocks impersonation and announces departures', async () => {
    const { client } = setup();
    const [a, b] = [client('a'), client('b')];
    await Promise.all([a.join(), b.join()]);
    const seen = () =>
      b.received.flatMap((m) => (m.type === 'awareness' ? decodePresence(m.update) : []));

    a.send({ type: 'awareness', doc: 'a', update: state(7, 1, { user: { name: 'root' } }) });
    await tick();
    expect(seen()).toEqual([{ clientId: 7, clock: 1, state: { user: { name: 'a' } } }]);

    b.send({ type: 'awareness', doc: 'a', update: state(7, 5, null) });
    await tick();
    expect(a.types()).not.toContain('awareness');

    a.session.disconnect();
    await tick();
    expect(seen().at(-1)).toEqual({ clientId: 7, clock: 2, state: null });
  });
});

describe('status', () => {
  const clean: SyncFacts = {
    connection: 'online',
    unsaved: false,
    unsynced: false,
    caughtUp: true,
    error: null,
  };
  it.each([
    [{}, 'synced'],
    [{ unsynced: true }, 'syncing'],
    [{ unsaved: true }, 'syncing'],
    [{ caughtUp: false }, 'syncing'],
    [{ connection: 'offline' }, 'offline'],
    [{ connection: 'offline', unsynced: true }, 'saved_locally'],
    [{ connection: 'connecting', unsynced: true }, 'saved_locally'],
    [{ connection: 'offline', unsynced: true, unsaved: true }, 'syncing'],
    [{ error: 'forbidden' }, 'error'],
  ] as const)('%o is %s', (facts, expected) => {
    expect(deriveStatus({ ...clean, ...facts })).toBe(expected);
  });
});
