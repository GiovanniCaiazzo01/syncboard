import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WorkspaceModel, workspaceDocName } from '@syncboard/domain';
import type { SyncClient } from '@syncboard/sync';
import pg from 'pg';
import { afterAll, expect, it } from 'vitest';
import * as Y from 'yjs';
import { freePort } from '../scripts/postgres.ts';
import { PgDocStore } from '../src/db/doc-store.ts';
import { Browser, ORIGIN, createDatabase, isSynced, until } from './helpers.ts';

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const CRASHES = 6;
let child: ChildProcess | null = null;
afterAll(() => void child?.kill('SIGKILL'));

function start(databaseUrl: string, port: number): Promise<void> {
  const started = spawn(process.execPath, [MAIN], {
    env: {
      PATH: process.env['PATH'],
      DATABASE_URL: databaseUrl,
      PORT: String(port),
      PUBLIC_ORIGIN: ORIGIN,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  child = started;
  return new Promise((resolve, reject) => {
    started.stdout.once('data', () => resolve());
    started.once('exit', (code) => reject(new Error(`Server exited with ${code}`)));
  });
}

async function kill(): Promise<void> {
  const exited = new Promise((resolve) => child!.once('exit', resolve));
  child!.kill('SIGKILL');
  await exited;
}

it('loses nothing it confirmed when killed in the middle of writing', async () => {
  const database = await createDatabase();
  const port = await freePort();
  await start(database, port);
  const db = new pg.Pool({ connectionString: database, max: 1 });

  const alice = await Browser.guest(port, 'Alice');
  const bob = await Browser.guest(port, 'Bob');
  const { id } = await alice.createWorkspace();
  await alice.invite(id, bob);
  const name = workspaceDocName(id);

  const devices = await Promise.all(
    [alice, bob].map(async (browser) => {
      const client: SyncClient = browser.syncClient();
      const replica = client.acquire(name);
      await replica.ready;
      return { client, model: new WorkspaceModel(replica.doc) };
    }),
  );
  await until(() => devices.every((d) => isSynced(d.client)), 'both are synced');

  const created = new Set<string>();
  const confirmed = new Set<string>();
  for (const { client, model } of devices) {
    client.subscribe(() => {
      if (isSynced(client)) for (const task of model.listTasks()) confirmed.add(task.id);
    });
  }
  let writing = true;
  const writers = devices.map(async ({ model }, i) => {
    while (writing) {
      created.add(model.createTask({ title: `From ${i}`, createdBy: 'x' }));
      // Slow enough that "synced" is reached between writes.
      await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 90));
    }
  });

  let confirmedUnderFire = 0;
  for (let crash = 0; crash < CRASHES; crash++) {
    await new Promise((resolve) => setTimeout(resolve, 250 + Math.random() * 350));
    await kill();
    const doc = new Y.Doc();
    for (const update of (await new PgDocStore(db).load(name)).updates) Y.applyUpdate(doc, update);
    const onDisk = new WorkspaceModel(doc);
    for (const task of confirmed) expect(onDisk.getTask(task)).not.toBeNull();
    confirmedUnderFire = confirmed.size;
    await start(database, port);
    for (const { client } of devices) client.retryNow();
    await until(() => devices.every((d) => d.client.getSnapshot().caughtUp), 'reconnected');
  }
  writing = false;
  await Promise.all(writers);
  await until(() => devices.every((d) => isSynced(d.client)), 'both are synced');
  await until(
    () => devices.every((d) => d.model.listTasks().length === created.size),
    'both have every task',
  );
  expect(confirmedUnderFire).toBeGreaterThan(10);
  expect(devices[0]!.model.listTasks()).toEqual(devices[1]!.model.listTasks());

  alice.close();
  bob.close();
  await db.end();
  const exit = new Promise((resolve) => child!.once('exit', resolve));
  child!.kill('SIGTERM');
  expect(await exit).toBe(0);
  child = null;
}, 40_000);
