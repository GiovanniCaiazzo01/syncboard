import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

export interface LocalPostgres {
  url: string;
  stop(): Promise<void>;
}

/** A real PostgreSQL without Docker. Omit `dir` for one that is deleted afterwards. */
export async function startPostgres(
  options: { dir?: string; port?: number } = {},
): Promise<LocalPostgres> {
  const dir = options.dir ?? (await mkdtemp(join(tmpdir(), 'syncboard-pg-')));
  const port = options.port ?? (await freePort());
  const log: string[] = [];
  const postgres = new EmbeddedPostgres({
    databaseDir: dir,
    port,
    user: 'syncboard',
    password: 'syncboard',
    persistent: options.dir !== undefined,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
    onLog: (message) => log.push(String(message)),
    onError: (message) => log.push(String(message)),
  });
  const { existsSync } = await import('node:fs');
  try {
    if (!existsSync(join(dir, 'PG_VERSION'))) await postgres.initialise();
    await postgres.start();
  } catch (error) {
    throw new Error(`PostgreSQL did not start\n${log.slice(-10).join('\n')}`, { cause: error });
  }
  return {
    url: `postgres://syncboard:syncboard@127.0.0.1:${port}/postgres`,
    async stop() {
      await postgres.stop();
      if (!options.dir) await rm(dir, { recursive: true, force: true });
    },
  };
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}
