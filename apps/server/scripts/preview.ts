// The production build on a temporary database, for end-to-end tests and a quick look.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startPostgres } from './postgres.ts';

const port = process.env['PORT'] ?? '4300';
const postgres = await startPostgres();
const server = spawn(
  process.execPath,
  [fileURLToPath(new URL('../src/main.ts', import.meta.url))],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: port,
      PUBLIC_ORIGIN: `http://localhost:${port}`,
      DATABASE_URL: postgres.url,
      WEB_DIR: fileURLToPath(new URL('../../web/dist/', import.meta.url)),
      GUEST_LIMIT_PER_HOUR: '100000',
    },
  },
);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.kill(signal));
server.on('exit', (code) => {
  void postgres.stop().finally(() => process.exit(code ?? 0));
});
