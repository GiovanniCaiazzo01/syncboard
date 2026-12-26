import { WorkspaceModel, SCHEMA_VERSION, TASK_STATUSES, workspaceDocName } from '@syncboard/domain';
import * as Y from 'yjs';
import { SyncClient, SyncServer, type Replica } from '../src/index.ts';
import {
  SimDocStore,
  SimLocalStore,
  SimNetwork,
  VirtualTime,
  createRandom,
} from '../src/testing/index.ts';

export interface SimulationOptions {
  seed: number;
  devices?: number;
  steps?: number;
}

export interface SimulationResult {
  operations: number;
  serverCrashes: number;
  appRestarts: number;
  syncedChecks: number;
  trace: string[];
  finalState: unknown;
}

const WORKSPACE = workspaceDocName('00000000-0000-4000-8000-000000000001');

/**
 * Several devices edit one workspace while networks drop, apps are killed, the
 * server crashes and its disk fails. Everything derives from the seed.
 *
 * Checked throughout: a device that shows "Synced" has nothing the server's
 * disk lacks. Checked at the end, once the faults stop: all replicas are equal,
 * and every change that was ever saved on a device still exists.
 */
export async function simulate(options: SimulationOptions): Promise<SimulationResult> {
  const { seed, steps = 60 } = options;
  const random = createRandom(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const time = new VirtualTime(random);
  const store = new SimDocStore(time);
  const network = new SimNetwork(time, { duplicate: 0.15, reorderMs: random() < 0.5 ? 60 : 0 });
  const trace: string[] = [];
  const result = { operations: 0, serverCrashes: 0, appRestarts: 0, syncedChecks: 0 };
  let ids = 0;
  let violation: Error | null = null;

  const log = (text: string) => trace.push(`${time.now().toFixed(0).padStart(7)}  ${text}`);
  const fail = (message: string): never => {
    throw new Error(`Seed ${seed}: ${message}\n${trace.slice(-40).join('\n')}`);
  };

  let killServer = () => {};
  const startServer = () => {
    // A killed process runs no more timers. Without this, a crashed server
    // would live on and compact stale state over its successor's data.
    let alive = true;
    killServer = () => (alive = false);
    network.server = new SyncServer({
      store,
      schemaVersion: SCHEMA_VERSION,
      scheduler: {
        now: () => time.now(),
        random: time.random,
        after: (ms, fn) => time.after(ms, () => alive && fn()),
      },
      idleMs: 400,
      authorize: async () => 'ok',
    });
  };

  class Device {
    readonly name: string;
    readonly local = new SimLocalStore(time);
    readonly link: ReturnType<SimNetwork['attach']>;
    client!: SyncClient;
    replica!: Replica;
    model!: WorkspaceModel;
    loaded = false;
    private wasSynced = false;
    /** Changes made since the last moment everything here was saved. */
    volatile: string[] = [];

    constructor(name: string) {
      this.name = name;
      this.link = network.attach({ userId: name, identity: { name } });
      this.start();
    }

    start() {
      this.loaded = false;
      this.wasSynced = false;
      const client = new SyncClient({
        connect: this.link.connect,
        store: this.local,
        schemaVersion: SCHEMA_VERSION,
        scheduler: time,
        clientId: () => Math.floor(random() * 2 ** 32),
      });
      this.client = client;
      const replica = client.acquire(WORKSPACE);
      this.replica = replica;
      // y-protocols renews presence on a real-time interval. Not under virtual time.
      clearInterval(replica.awareness._checkInterval as NodeJS.Timeout);
      this.model = new WorkspaceModel(replica.doc, {
        now: () => time.now(),
        newId: () => `task-${++ids}`,
      });
      void replica.ready.then(() => {
        if (this.client === client) this.loaded = true;
      });
      client.subscribe(() => {
        if (this.client === client) this.check();
      });
      client.connect();
    }

    /** The process is killed: whatever was only in memory is gone. */
    kill() {
      this.local.disk.crash();
      const old = this.client;
      this.client = null!;
      old.destroy();
      this.volatile = [];
      this.start();
    }

    private check() {
      const snapshot = this.client.getSnapshot();
      if (!snapshot.unsaved && this.loaded) {
        for (const token of this.volatile) mustSurvive.add(token);
        this.volatile = [];
      }
      const synced = snapshot.status === 'synced';
      if (synced && !this.wasSynced) {
        result.syncedChecks += 1;
        const lacking = missingFrom(store.rows.get(WORKSPACE) ?? [], this.replica.doc);
        if (lacking)
          violation ??= new Error(`${this.name} shows Synced, but the disk lacks changes`);
      }
      this.wasSynced = synced;
    }
  }

  const mustSurvive = new Set<string>();
  startServer();
  const devices = Array.from({ length: options.devices ?? 3 }, (_, i) => new Device(`d${i + 1}`));

  const edit = (device: Device) => {
    if (!device.loaded) return;
    const { model } = device;
    const tasks = model.listTasks();
    const task = tasks.length > 0 ? pick(tasks) : null;
    result.operations += 1;
    const roll = random();
    if (!task || roll < 0.2) {
      const id = model.createTask({ title: `T${ids}`, createdBy: device.name });
      device.volatile.push(id);
      log(`${device.name} creates ${id}`);
    } else if (roll < 0.35) {
      model.renameTask(task.id, `R${result.operations}`);
      log(`${device.name} renames ${task.id}`);
    } else if (roll < 0.55) {
      const status = pick(TASK_STATUSES);
      model.moveTask(task.id, status);
      log(`${device.name} moves ${task.id} to ${status}`);
    } else if (roll < 0.62) {
      model.deleteTask(task.id);
      log(`${device.name} deletes ${task.id}`);
    } else if (roll < 0.68) {
      const deleted = model.listTasks({ deleted: true });
      if (deleted.length > 0) {
        const target = pick(deleted).id;
        model.restoreTask(target);
        log(`${device.name} restores ${target}`);
      }
    } else {
      const description = model.getTaskDescription(task.id)!;
      let text = description.get(0) as Y.XmlText | undefined;
      if (!text) {
        text = new Y.XmlText();
        description.insert(0, [text]);
      }
      const plain = String(text);
      const words: string[] = plain.match(/<\d+>/g) ?? [];
      if (words.length > 3 && random() < 0.3) {
        // Deletions never show up in state vectors, so they need their own coverage.
        const word = pick(words);
        text.delete(plain.indexOf(word), word.length);
        removed.add(word);
        log(`${device.name} removes ${word} from ${task.id}`);
      } else {
        const word = `<${result.operations}>`;
        // Only between words, so that finding a word again later is meaningful.
        const boundaries = [0, ...[...plain.matchAll(/>/g)].map((m) => m.index + 1)];
        text.insert(pick(boundaries), word);
        device.volatile.push(word);
        log(`${device.name} writes ${word} in ${task.id}`);
      }
    }
  };
  const removed = new Set<string>();

  const crashServer = () => {
    log('server crashes');
    result.serverCrashes += 1;
    network.server = null;
    killServer();
    store.disk.crash();
    network.cutAll();
    time.after(random() * 1500, startServer);
  };

  for (let step = 0; step < steps; step++) {
    const device = pick(devices);
    const roll = random();
    if (roll < 0.72) edit(device);
    else if (roll < 0.79) {
      log(`${device.name} goes offline`);
      device.link.setOnline(false);
    } else if (roll < 0.88) {
      log(`${device.name} goes online`);
      device.link.setOnline(true);
      device.client.retryNow();
    } else if (roll < 0.91) {
      log(`${device.name} stalls`);
      device.link.stall();
    } else if (roll < 0.95) {
      log(`${device.name} is killed`);
      result.appRestarts += 1;
      device.kill();
    } else if (roll < 0.975) {
      if (network.server) crashServer();
    } else {
      log('server disk fails once');
      store.disk.failNextWrites = 1;
    }
    await time.advance(random() < 0.15 ? random() * 3000 : random() * 80);
    if (violation) fail((violation as Error).message);
  }

  log('faults stop');
  store.disk.failNextWrites = 0;
  for (const device of devices) {
    device.link.setOnline(true);
    device.client.retryNow();
  }
  // A stalled connection looks healthy until the ping times out, and nothing of
  // our own is unsynced meanwhile. So wait that out before trusting the status.
  await time.advance(30_000);
  for (let i = 0; i < 40; i++) {
    await time.advance(2_000);
    if (devices.every((d) => d.client.getSnapshot().status === 'synced')) break;
  }
  // One more round trip, for changes still on their way to the others.
  await time.advance(2_000);
  if (violation) fail((violation as Error).message);

  const newcomer = new Device('newcomer');
  await time.advance(5_000);
  const all = [...devices, newcomer];

  for (const device of all) {
    const { status } = device.client.getSnapshot();
    if (status !== 'synced') fail(`${device.name} ends as "${status}"`);
  }
  const states = all.map((device) => readState(device.model));
  states.forEach((state, i) => {
    if (JSON.stringify(state) !== JSON.stringify(states[0])) {
      fail(`${all[i]!.name} differs from ${all[0]!.name}`);
    }
  });
  const text = JSON.stringify(states[0]);
  for (const token of mustSurvive) {
    if (!removed.has(token) && !text.includes(token)) fail(`${token} was saved but is gone`);
  }
  for (const word of text.match(/<\d+>/g) ?? []) {
    if (text.split(word).length !== 2) fail(`${word} is duplicated`);
  }

  for (const device of all) device.client.destroy();
  await time.advance(1_000);
  return { ...result, trace, finalState: states[0] };
}

function readState(model: WorkspaceModel) {
  return [...model.listTasks(), ...model.listTasks({ deleted: true })].map((task) => ({
    ...task,
    description: model.getTaskDescription(task.id)?.toString() ?? null,
  }));
}

/** Whether `doc` holds any insertion or deletion that `updates` do not. */
function missingFrom(updates: Uint8Array[], doc: Y.Doc): boolean {
  const stored = new Y.Doc();
  for (const update of updates) Y.applyUpdate(stored, update);
  let changed = false;
  stored.on('update', () => (changed = true));
  Y.applyUpdate(stored, Y.encodeStateAsUpdate(doc));
  stored.destroy();
  return changed;
}
