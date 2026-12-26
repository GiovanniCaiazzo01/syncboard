// Proves that the simulator can fail: plants one known bug at a time in a
// temporary copy of this package and requires a randomized run to notice it.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const PARALLEL = 4;

// Not listed: removing the missing-dependencies check in Room.receive. A correct
// client cannot trigger it, so the simulator cannot either; test/server.test.ts
// covers it with a hand-made update.
const MUTANTS = [
  {
    name: 'acknowledge before the commit',
    file: 'src/server/room.ts',
    from: "this.whenDurable(() => member.send({ type: 'ack', doc: this.name, batchId }));",
    to: "member.send({ type: 'ack', doc: this.name, batchId }); this.flush();",
  },
  {
    name: 'keep using a room whose write failed',
    file: 'src/server/room.ts',
    from: 'this.failed = true;',
    to: 'for (const waiter of this.waiters) waiter(); return;',
  },
  {
    name: 'send nothing back when reconnecting',
    file: 'src/client/replica.ts',
    from: 'this.sendBatch(Y.encodeStateAsUpdate(this.doc, message.stateVector));',
    to: '',
  },
  {
    name: 'compare only state vectors, which miss deletions',
    file: 'src/client/replica.ts',
    from: 'this.sendBatch(Y.encodeStateAsUpdate(this.doc, message.stateVector));',
    to: `if (Y.encodeStateAsUpdate(this.doc, message.stateVector)[0] !== 0)
          this.sendBatch(Y.encodeStateAsUpdate(this.doc, message.stateVector));
        else this.checkSynced();`,
  },
  {
    name: 'report changes as saved before they are',
    file: 'src/client/replica.ts',
    from: 'return this.storing || this.toStore.length > 0;',
    to: 'return false;',
  },
  {
    name: 'ignore storage loaded from an earlier session',
    file: 'src/client/replica.ts',
    from: 'for (const update of updates) Y.applyUpdate(this.doc, update, STORAGE_ORIGIN);',
    to: 'void updates;',
  },
];

async function check(mutant) {
  // Inside the package, so that dependencies resolve as usual.
  const dir = await mkdtemp(join(root, '.mutant-'));
  try {
    for (const part of ['src', 'test'])
      await cp(join(root, part), join(dir, part), { recursive: true });
    const file = join(dir, mutant.file);
    const source = await readFile(file, 'utf8');
    if (source.split(mutant.from).length !== 2) throw new Error(`Cannot plant "${mutant.name}"`);
    await writeFile(
      file,
      source.replace(mutant.from, () => mutant.to),
    );
    await writeFile(
      join(dir, 'run.mts'),
      `import { simulate } from './test/simulation.ts';
       for (let seed = 1; seed <= 300; seed++) {
         try { await simulate({ seed }); }
         catch (error) {
           console.log('seed ' + seed + ': ' + error.message.split('\\n')[0].replace(/^Seed \\d+: /, ''));
           process.exit(42);
         }
       }
       process.exit(0);`,
    );
    return await new Promise((resolve) => {
      const child = spawn(process.execPath, [join(dir, 'run.mts')]);
      let output = '';
      child.stdout.on('data', (data) => (output += data));
      child.stderr.on('data', (data) => (output += data));
      child.on('close', (code) => resolve({ ...mutant, code, output: output.trim() }));
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const queue = [...MUTANTS];
const results = [];
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
      results.push(await check(mutant));
    }
  }),
);
for (const { name, code, output } of results) {
  console.log(
    `${code === 42 ? 'caught  ' : 'MISSED  '} ${name}\n          ${output.slice(0, 600)}`,
  );
}
if (results.some((result) => result.code !== 42)) process.exitCode = 1;
