// Development server with its own PostgreSQL, kept in .data/ at the repository root.
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { startPostgres } from './postgres.ts';

const data = fileURLToPath(new URL('../../../.data/', import.meta.url));
let database = process.env['DATABASE_URL'];
let stopDatabase = async () => {};
if (!database) {
  await mkdir(data, { recursive: true });
  const postgres = await startPostgres({ dir: `${data}postgres`, port: 54329 });
  database = postgres.url;
  stopDatabase = () => postgres.stop();
}

const main = fileURLToPath(new URL('../src/main.ts', import.meta.url));
const server = spawn(process.execPath, ['--watch', '--watch-preserve-output', main], {
  stdio: 'inherit',
  env: { PUBLIC_ORIGIN: 'http://localhost:5173', ...process.env, DATABASE_URL: database },
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.kill(signal));
server.on('exit', (code) => {
  void stopDatabase().finally(() => process.exit(code ?? 0));
});
