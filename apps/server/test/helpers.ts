import { randomBytes } from 'node:crypto';
import { SCHEMA_VERSION } from '@syncboard/domain';
import { SyncClient, type Connect } from '@syncboard/sync';
import { SimLocalStore } from '@syncboard/sync/testing';
import pg from 'pg';
import { inject } from 'vitest';
import { WebSocket } from 'ws';
import type {
  InviteResponse,
  MeResponse,
  SessionUser,
  WorkspaceSummary,
} from '../src/api-types.ts';
import type { Config } from '../src/config.ts';

export const ORIGIN = 'http://syncboard.test';

export async function createDatabase(): Promise<string> {
  const admin = new pg.Client({ connectionString: inject('postgresUrl') });
  await admin.connect();
  const name = `test_${randomBytes(6).toString('hex')}`;
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = new URL(inject('postgresUrl'));
  url.pathname = `/${name}`;
  return url.href;
}

export const testConfig = (databaseUrl: string): Config => ({
  PORT: 0,
  HOST: '127.0.0.1',
  DATABASE_URL: databaseUrl,
  PUBLIC_ORIGIN: ORIGIN,
  TRUST_PROXY: false,
  GUEST_LIMIT_PER_HOUR: 20,
});

/** A browser as far as the server can tell: it keeps cookies and sends an origin. */
export class Browser {
  port: number;
  cookies = new Map<string, string>();
  user!: SessionUser;
  private readonly clients: SyncClient[] = [];

  constructor(port: number) {
    this.port = port;
  }

  static async guest(port: number, name: string): Promise<Browser> {
    const browser = new Browser(port);
    browser.user = await browser.json<SessionUser>('POST', '/api/auth/guest', { name });
    return browser;
  }

  get cookieHeader(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async request(
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    const response = await fetch(`http://127.0.0.1:${this.port}${path}`, {
      method,
      redirect: 'manual',
      headers: { origin: ORIGIN, cookie: this.cookieHeader, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair = ''] = cookie.split(';');
      const at = pair.indexOf('=');
      const value = pair.slice(at + 1);
      if (value === '') this.cookies.delete(pair.slice(0, at));
      else this.cookies.set(pair.slice(0, at), value);
    }
    return response;
  }

  async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.request(method, path, body);
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status}`);
    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  me = () => this.json<MeResponse>('GET', '/api/me');
  createWorkspace = (name = 'Team') =>
    this.json<WorkspaceSummary>('POST', '/api/workspaces', { name });

  async invite(workspaceId: string, guest: Browser): Promise<void> {
    const { url } = await this.json<{ url: string }>(
      'POST',
      `/api/workspaces/${workspaceId}/invites`,
    );
    const token = url.split('/').at(-1)!;
    await guest.json<InviteResponse>('POST', `/api/invites/${token}/accept`);
  }

  /** Reads the port on every attempt, so clients follow a restarted server. */
  connect: Connect = (handlers) => {
    const socket = new WebSocket(`ws://127.0.0.1:${this.port}/sync`, {
      headers: { origin: ORIGIN, cookie: this.cookieHeader },
    });
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      handlers.onClose();
    };
    socket.on('open', () => handlers.onOpen());
    socket.on('message', (data: Buffer) => handlers.onMessage(new Uint8Array(data)));
    socket.on('close', close);
    socket.on('error', close);
    return {
      send: (data) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(data);
      },
      close: () => {
        socket.close();
        close();
      },
    };
  };

  syncClient(): SyncClient {
    const immediately = {
      now: () => 0,
      random: () => 0,
      after: (_: number, fn: () => void) => {
        const id = setImmediate(fn);
        return () => clearImmediate(id);
      },
    };
    const client = new SyncClient({
      connect: this.connect,
      store: new SimLocalStore(immediately),
      schemaVersion: SCHEMA_VERSION,
    });
    this.clients.push(client);
    client.connect();
    return client;
  }

  close(): void {
    for (const client of this.clients) client.destroy();
  }
}

export async function until(condition: () => boolean, what: string, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export const isSynced = (client: SyncClient): boolean => client.getSnapshot().status === 'synced';
