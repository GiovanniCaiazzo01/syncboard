import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { SCHEMA_VERSION, parseDocName } from '@syncboard/domain';
import { SyncServer } from '@syncboard/sync';
import pg from 'pg';
import { Accounts } from './accounts.ts';
import type { Config } from './config.ts';
import { PgDocStore } from './db/doc-store.ts';
import { applySchema } from './db/schema.ts';
import { acquireWriterLock } from './db/writer-lock.ts';
import { documentAccess } from './document-access.ts';
import { createApp } from './http/app.ts';
import { createGitHubOAuth, type GitHubOAuth } from './http/github.ts';
import { attachWebSocket } from './http/websocket.ts';

export interface RunningServer {
  port: number;
  sync: SyncServer;
  close(): Promise<void>;
}

export async function startServer(
  config: Config,
  options: { github?: GitHubOAuth; onLockLost?: () => void; lockWaitMs?: number } = {},
): Promise<RunningServer> {
  const releaseLock = await acquireWriterLock(config.DATABASE_URL, {
    waitMs: options.lockWaitMs ?? 30_000,
    onLost: options.onLockLost ?? (() => {}),
  });
  const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (error) => console.error('Database connection lost', error.message));
  await applySchema(pool);

  const accounts = new Accounts(pool);
  const sync = new SyncServer({
    store: new PgDocStore(pool),
    schemaVersion: SCHEMA_VERSION,
    authorize: documentAccess(pool, accounts),
    rateLimit: { messagesPerSecond: 200, burst: 2000 },
    onError: (error) => console.error('Sync error', error),
  });

  const github =
    options.github ??
    (config.GITHUB_CLIENT_ID && config.GITHUB_CLIENT_SECRET
      ? createGitHubOAuth({
          clientId: config.GITHUB_CLIENT_ID,
          clientSecret: config.GITHUB_CLIENT_SECRET,
          redirectUri: `${config.PUBLIC_ORIGIN}/api/auth/github/callback`,
        })
      : null);

  const app = createApp({
    accounts,
    publicOrigin: config.PUBLIC_ORIGIN,
    github,
    trustProxy: config.TRUST_PROXY,
    guestLimitPerHour: config.GUEST_LIMIT_PER_HOUR,
    revoke: (workspaceId, userId) =>
      sync.revoke(userId, (doc) => parseDocName(doc)?.workspaceId === workspaceId),
    endSession: (key) => sync.endSessions(key),
    isHealthy: () =>
      pool.query('SELECT 1').then(
        () => true,
        () => false,
      ),
  });

  if (config.WEB_DIR) serveWebApp(app, config.WEB_DIR);

  const http = await new Promise<Server>((resolve) => {
    const server = serve({ fetch: app.fetch, port: config.PORT, hostname: config.HOST }, () =>
      resolve(server),
    ) as Server;
  });
  const websocket = attachWebSocket(http, { sync, accounts, publicOrigin: config.PUBLIC_ORIGIN });

  const cleanUp = () =>
    accounts.deleteExpired().catch((error: unknown) => console.error('Cleanup failed', error));
  void cleanUp();
  const cleanupTimer = setInterval(() => void cleanUp(), 60 * 60 * 1000);

  return {
    port: (http.address() as AddressInfo).port,
    sync,
    async close() {
      clearInterval(cleanupTimer);
      const closed = new Promise((resolve) => http.close(resolve));
      // Stores everything already received before connections and database go.
      await sync.shutdown();
      websocket.close();
      http.closeAllConnections();
      await closed;
      await pool.end();
      await releaseLock();
    },
  };
}

function serveWebApp(app: ReturnType<typeof createApp>, root: string): void {
  app.use('/assets/*', async (c, next) => {
    await next();
    // File names contain a content hash, so a file never changes.
    if (c.res.ok) c.header('cache-control', 'public, max-age=31536000, immutable');
  });
  app.use('/assets/*', serveStatic({ root }));
  // Not the page below: a browser would cache it in place of the missing script.
  app.all('/assets/*', (c) => c.text('Not found', 404));

  app.use('*', async (c, next) => {
    await next();
    c.header('cache-control', 'no-cache');
  });
  app.use('*', serveStatic({ root }));
  app.get('*', serveStatic({ root, path: 'index.html' }));
}
