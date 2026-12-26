import { WorkspaceModel, documentDocName, workspaceDocName } from '@syncboard/domain';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { PgDocStore } from '../src/db/doc-store.ts';
import { startServer, type RunningServer } from '../src/server.ts';
import { Browser, createDatabase, isSynced, testConfig, until } from './helpers.ts';

let server: RunningServer;
let database: string;
let db: pg.Pool;
let lockLost = 0;
let alice: Browser;
let bob: Browser;
let workspaceId: string;
let name: string;

beforeAll(async () => {
  database = await createDatabase();
  db = new pg.Pool({ connectionString: database, max: 2 });
  db.on('error', () => {});
  server = await startServer(testConfig(database), { onLockLost: () => (lockLost += 1) });
});
afterAll(async () => {
  await server.close();
  await db.end();
});
beforeEach(async () => {
  alice = await Browser.guest(server.port, 'Alice');
  bob = await Browser.guest(server.port, 'Bob');
  workspaceId = (await alice.createWorkspace()).id;
  name = workspaceDocName(workspaceId);
});
afterEach(() => {
  alice.close();
  bob.close();
});

async function open(browser: Browser) {
  const client = browser.syncClient();
  const replica = client.acquire(name);
  await replica.ready;
  return { client, replica, model: new WorkspaceModel(replica.doc) };
}

async function stored(doc = name): Promise<WorkspaceModel> {
  const ydoc = new Y.Doc();
  for (const update of (await new PgDocStore(db).load(doc)).updates) Y.applyUpdate(ydoc, update);
  return new WorkspaceModel(ydoc);
}

describe('collaboration over a real socket and database', () => {
  it('syncs two members, with verified identities', async () => {
    await alice.invite(workspaceId, bob);
    const [a, b] = [await open(alice), await open(bob)];
    await until(() => isSynced(a.client) && isSynced(b.client), 'both are synced');
    a.replica.awareness.setLocalStateField('user', { name: 'Somebody else' });
    const id = a.model.createTask({ title: 'Ship it', createdBy: alice.user.id });
    await until(() => b.model.getTask(id) !== null, 'Bob sees the task');
    await until(() => isSynced(a.client), 'Alice is synced');
    expect((await stored()).getTask(id)?.title).toBe('Ship it');
    const seen = () => b.replica.awareness.getStates().get(a.replica.doc.clientID);
    await until(() => seen() !== undefined, 'Bob sees Alice');
    expect(seen()).toMatchObject({ user: { id: alice.user.id, name: 'Alice' } });
  });

  it('refuses outsiders, bad names and foreign origins', async () => {
    const eve = await open(bob);
    await until(() => eve.client.getSnapshot().error === 'forbidden', 'Bob is refused');
    eve.model.createTask({ title: 'Sneaky', createdBy: 'x' });
    const other = eve.client.acquire('anything');
    await until(() => other.error === 'forbidden', 'a bad name is refused');
    expect((await stored()).listTasks()).toEqual([]);

    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/sync`, {
      headers: { origin: 'https://evil.test', cookie: alice.cookieHeader },
    });
    const message = await new Promise<string>((resolve) =>
      socket.on('error', (error) => resolve(error.message)),
    );
    expect(message).toContain('403');
  });

  it('tells a signed-out client to sign in, and stops retrying', async () => {
    const client = new Browser(server.port).syncClient();
    await until(() => client.getSnapshot().error === 'unauthenticated', 'the client is refused');
    expect(client.getSnapshot().connection).toBe('offline');
    client.destroy();
  });

  it('closes live connections of a sign-in that ends', async () => {
    const { client } = await open(alice);
    await until(() => isSynced(client), 'synced');
    await alice.request('POST', '/api/auth/logout');
    await until(() => client.getSnapshot().error === 'unauthenticated', 'the socket is closed');
  });

  it('cuts off a removed member at once, but not the others', async () => {
    await alice.invite(workspaceId, bob);
    const [a, b] = [await open(alice), await open(bob)];
    await until(() => isSynced(a.client) && isSynced(b.client), 'both are synced');
    await alice.json('DELETE', `/api/workspaces/${workspaceId}/members/${bob.user.id}`);
    await until(() => b.client.getSnapshot().error === 'forbidden', 'Bob is cut off');
    b.model.createTask({ title: 'Too late', createdBy: bob.user.id });
    a.model.createTask({ title: 'Still here', createdBy: alice.user.id });
    await until(() => isSynced(a.client), 'Alice is synced');
    expect((await stored()).listTasks().map((t) => t.title)).toEqual(['Still here']);
  });

  it('compacts, and keeps documents apart', async () => {
    const { client, model } = await open(alice);
    const documentName = documentDocName(workspaceId, crypto.randomUUID());
    const page = client.acquire(documentName);
    await until(() => isSynced(client), 'both documents are synced');
    page.doc.getText('t').insert(0, 'page');
    for (let i = 0; i < 230; i++) {
      model.createTask({ title: `Task ${i}`, createdBy: 'a' });
      // Separate batches, so that they become separate rows.
      await new Promise((resolve) => setTimeout(resolve, 28));
    }
    await until(() => isSynced(client), 'everything is synced');
    const { rows } = await db.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM document_updates WHERE doc = $1',
      [name],
    );
    expect(rows[0]!.count).toBeLessThan(200);
    expect((await stored()).listTasks()).toHaveLength(230);
    const text = (await stored(documentName)).doc.getText('t');
    expect(String(text)).toBe('page');
  });

  it('recovers when the database drops its connections', async () => {
    const { client, model } = await open(alice);
    await until(() => isSynced(client), 'synced');
    for (let i = 0; i < 30; i++) {
      model.createTask({ title: `Task ${i}`, createdBy: 'a' });
      if (i % 10 === 5) {
        // Everything except the idle connection that holds the writer lock.
        await db.query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
           WHERE datname = current_database() AND pid <> pg_backend_pid()
             AND pid NOT IN (SELECT pid FROM pg_locks WHERE locktype = 'advisory')`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
    await until(() => isSynced(client), 'synced again');
    expect((await stored()).listTasks()).toHaveLength(30);
  });
});

describe('writer lock', () => {
  it('refuses a second server on the same database', async () => {
    await expect(startServer(testConfig(database), { lockWaitMs: 300 })).rejects.toThrow(
      'Another Syncboard server',
    );
  });

  it('reports a lost lock', async () => {
    await db.query(
      `SELECT pg_terminate_backend(pid) FROM pg_locks
       WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`,
    );
    await until(() => lockLost === 1, 'the lock is reported lost');
  });
});
