// 20 people edit one board at once. Clients and server share the machine but not
// the process; the database is a local PostgreSQL with its default durability.
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { SCHEMA_VERSION, WorkspaceModel, workspaceDocName } from '@syncboard/domain';
import { MemoryLocalStore, SyncClient, type Connect } from '@syncboard/sync';
import { WebSocket } from 'ws';
import { freePort, startPostgres } from '../apps/server/scripts/postgres.ts';
import { percentiles, report, round, sleep } from './lib.ts';

const PEOPLE = 20;
const EDITS_PER_SECOND = 4;
const WARMUP_MS = 3_000;
const MEASURE_MS = 15_000;
const TASKS = 200;

const postgres = await startPostgres();
const port = await freePort();
const origin = `http://127.0.0.1:${port}`;
const main = fileURLToPath(new URL('../apps/server/src/main.ts', import.meta.url));
const server = spawn(process.execPath, [main], {
  env: {
    PATH: process.env['PATH'],
    PORT: String(port),
    DATABASE_URL: postgres.url,
    PUBLIC_ORIGIN: origin,
    GUEST_LIMIT_PER_HOUR: '1000',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((resolve) => server.stdout.once('data', resolve));

async function call<T>(cookie: string, path: string, body?: unknown) {
  const response = await fetch(origin + path, {
    method: 'POST',
    headers: { origin, cookie },
    body: JSON.stringify(body ?? {}),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return {
    data: (await response.json()) as T,
    cookie: response.headers.getSetCookie()[0]?.split(';')[0] ?? cookie,
  };
}

const connectAs =
  (cookie: string): Connect =>
  (handlers) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/sync`, { headers: { origin, cookie } });
    socket.on('open', () => handlers.onOpen());
    socket.on('message', (data: Buffer) => handlers.onMessage(new Uint8Array(data)));
    socket.on('close', () => handlers.onClose());
    return { send: (data) => socket.send(data), close: () => socket.close() };
  };

const owner = await call<{ id: string }>('', '/api/auth/guest', { name: 'Person 0' });
const workspace = await call<{ id: string }>(owner.cookie, '/api/workspaces', { name: 'Load' });
const invite = await call<{ url: string }>(
  owner.cookie,
  `/api/workspaces/${workspace.data.id}/invites`,
);
const token = invite.data.url.split('/').at(-1)!;

const people: { client: SyncClient; model: WorkspaceModel }[] = [];
for (let i = 0; i < PEOPLE; i++) {
  let { cookie } = owner;
  if (i > 0) {
    ({ cookie } = await call('', '/api/auth/guest', { name: `Person ${i}` }));
    await call(cookie, `/api/invites/${token}/accept`);
  }
  const client = new SyncClient({
    connect: connectAs(cookie),
    store: new MemoryLocalStore(),
    schemaVersion: SCHEMA_VERSION,
  });
  const replica = client.acquire(workspaceDocName(workspace.data.id));
  client.connect();
  people.push({ client, model: new WorkspaceModel(replica.doc) });
}
const allSynced = async () => {
  while (!people.every(({ client }) => client.getSnapshot().status === 'synced')) await sleep(5);
};
await allSynced();
for (let i = 0; i < TASKS; i++) people[0]!.model.createTask({ title: `Task ${i}`, createdBy: 'x' });
await allSynced();
await sleep(500);

const toOthers: number[] = [];
const toConfirmed: number[] = [];
const sentAt = new Map<string, number>();
let measuring = false;
people.forEach(({ model, client }, receiver) => {
  const seen = new Map<string, string>();
  model.observeTasks(() => {
    const now = performance.now();
    for (const { id, title } of model.listTasks()) {
      if (seen.get(id) === title) continue;
      seen.set(id, title);
      const sent = sentAt.get(title);
      if (measuring && sent !== undefined && !title.startsWith(`${receiver}:`)) {
        toOthers.push(now - sent);
      }
    }
  });
  // From an edit until this device may show "Synced".
  let since: number | null = null;
  client.subscribe(() => {
    const { unsynced } = client.getSnapshot();
    if (unsynced) since ??= performance.now();
    else if (since !== null) {
      if (measuring) toConfirmed.push(performance.now() - since);
      since = null;
    }
  });
});

const usage = async () => {
  const stat = (await readFile(`/proc/${server.pid}/stat`, 'utf8')).split(') ')[1]!.split(' ');
  const status = await readFile(`/proc/${server.pid}/status`, 'utf8');
  // Linux counts CPU time in ticks of 10 ms.
  const cpuMs = (Number(stat[11]) + Number(stat[12])) * 10;
  return { cpuMs, rssMB: Number(/VmRSS:\s+(\d+)/.exec(status)![1]) / 1024 };
};

let edits = 0;
let running = true;
const typing = people.map(async ({ model }, person) => {
  await sleep((person / PEOPLE) * (1000 / EDITS_PER_SECOND));
  while (running) {
    const tasks = model.listTasks();
    const title = `${person}:${edits++}`;
    sentAt.set(title, performance.now());
    model.renameTask(tasks[Math.floor(Math.random() * tasks.length)]!.id, title);
    await sleep((1000 / EDITS_PER_SECOND) * (0.5 + Math.random()));
  }
});
await sleep(WARMUP_MS);
measuring = true;
const [before, editsBefore] = [await usage(), edits];
await sleep(MEASURE_MS);
const [after, editsAfter] = [await usage(), edits];
measuring = false;
running = false;
await Promise.all(typing);
await allSynced();
await sleep(300);

const states = new Set(people.map(({ model }) => JSON.stringify(model.listTasks())));
if (states.size !== 1) throw new Error('The replicas differ');
await report('server-load', {
  people: PEOPLE,
  seconds: MEASURE_MS / 1000,
  editsPerSecond: round((editsAfter - editsBefore) / (MEASURE_MS / 1000)),
  editToOtherDevicesMs: percentiles(toOthers),
  editToConfirmedDurableMs: percentiles(toConfirmed),
  serverCpuPercentOfOneCore: round(((after.cpuMs - before.cpuMs) / MEASURE_MS) * 100),
  serverMemoryMB: round(after.rssMB),
});

for (const { client } of people) client.destroy();
const exited = new Promise((resolve) => server.once('exit', resolve));
server.kill('SIGTERM');
await exited;
await postgres.stop();
process.exit(0);
