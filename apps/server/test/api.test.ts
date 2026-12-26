import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GitHubProfile } from '../src/accounts.ts';
import type { WorkspaceMember } from '../src/api-types.ts';
import { startServer, type RunningServer } from '../src/server.ts';
import { Browser, ORIGIN, createDatabase, testConfig } from './helpers.ts';

let server: RunningServer;
let database: string;
let profile: GitHubProfile = { id: 1, name: 'Octo', avatarUrl: null };

beforeAll(async () => {
  database = await createDatabase();
  server = await startServer(testConfig(database), {
    github: {
      authorizeUrl: (state) => `https://github.test/authorize?state=${state}`,
      fetchProfile: async (code) => {
        if (code !== 'good') throw new Error('Bad code');
        return profile;
      },
    },
  });
});
afterAll(() => server.close());

const guest = (name = 'Alice') => Browser.guest(server.port, name);

async function gitHubSignIn(browser: Browser, returnTo = '/'): Promise<Response> {
  const start = await browser.request(
    'GET',
    `/api/auth/github?returnTo=${encodeURIComponent(returnTo)}`,
  );
  const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
  return browser.request('GET', `/api/auth/github/callback?code=good&state=${state}`);
}

describe('sessions', () => {
  it('signs a guest in and out', async () => {
    const alice = await guest();
    expect((await alice.me()).user).toMatchObject({ name: 'Alice', isGuest: true });
    const stolen = alice.cookieHeader;
    await alice.request('POST', '/api/auth/logout');
    expect((await alice.me()).user).toBeNull();
    // The token itself must be dead, not only the cookie.
    const thief = new Browser(server.port);
    const reply = await thief.request('GET', '/api/me', undefined, { cookie: stolen });
    expect(await reply.json()).toMatchObject({ user: null });
  });

  it('stores only hashes of tokens', async () => {
    const alice = await guest();
    const token = alice.cookies.get('syncboard_session')!;
    const db = new pg.Client({ connectionString: database });
    await db.connect();
    const { rows } = await db.query<{ row: string }>('SELECT s::text AS row FROM sessions s');
    await db.end();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some(({ row }) => row.includes(token))).toBe(false);
  });

  it('refuses changes from another origin', async () => {
    const alice = await guest();
    for (const origin of ['https://evil.test', '']) {
      const reply = await alice.request('POST', '/api/workspaces', { name: 'X' }, { origin });
      expect(reply.status).toBe(403);
    }
  });

  it('rejects invalid input', async () => {
    const browser = new Browser(server.port);
    expect((await browser.request('POST', '/api/auth/guest', { name: '  ' })).status).toBe(400);
    expect((await browser.request('POST', '/api/auth/guest')).status).toBe(400);
    expect((await browser.request('GET', '/api/nope')).status).toBe(404);
  });
});

describe('GitHub sign-in', () => {
  it('turns a guest into a permanent user who keeps their workspaces', async () => {
    profile = { id: 10, name: 'Octo', avatarUrl: 'https://avatars.githubusercontent.com/u/10' };
    const alice = await guest();
    const workspace = await alice.createWorkspace();
    expect(workspace.expiresAt).not.toBeNull();
    const reply = await gitHubSignIn(alice, '/w/abc');
    expect(reply.headers.get('location')).toBe('/w/abc');
    const me = await alice.me();
    expect(me.user).toMatchObject({ name: 'Octo', isGuest: false });
    expect(me.workspaces).toEqual([{ ...workspace, expiresAt: null }]);
  });

  it('merges a guest into an existing account', async () => {
    profile = { id: 11, name: 'Mona', avatarUrl: null };
    const first = new Browser(server.port);
    await gitHubSignIn(first);
    const old = await first.createWorkspace('Old');
    const second = await guest();
    const made = await second.createWorkspace('Made as guest');
    await gitHubSignIn(second);
    const me = await second.me();
    expect(me.workspaces.map((w) => w.id).sort()).toEqual([old.id, made.id].sort());
    expect(me.workspaces.every((w) => w.isOwner && w.expiresAt === null)).toBe(true);
  });

  it('rejects a forged state, a failed exchange and foreign redirects', async () => {
    const browser = new Browser(server.port);
    await browser.request('GET', '/api/auth/github');
    const forged = await browser.request('GET', '/api/auth/github/callback?code=good&state=nope');
    expect(forged.headers.get('location')).toBe('/?error=signin');
    const missing = await browser.request('GET', '/api/auth/github/callback?code=good&state=');
    expect(missing.headers.get('location')).toBe('/?error=signin');
    expect((await browser.me()).user).toBeNull();
    for (const target of ['//evil.test', 'https://evil.test', '/\\evil.test']) {
      const reply = await gitHubSignIn(new Browser(server.port), target);
      expect(reply.headers.get('location')).toBe('/');
    }
  });
});

describe('workspaces', () => {
  it('hides a workspace from outsiders', async () => {
    const [alice, eve] = [await guest(), await guest('Eve')];
    const { id } = await alice.createWorkspace();
    const attempts: [string, string][] = [
      ['GET', `/api/workspaces/${id}/members`],
      ['POST', `/api/workspaces/${id}/invites`],
      ['DELETE', `/api/workspaces/${id}`],
      ['DELETE', `/api/workspaces/${id}/members/${alice.user.id}`],
    ];
    for (const [method, path] of attempts) {
      expect((await eve.request(method, path)).status).toBe(404);
      expect((await new Browser(server.port).request(method, path)).status).toBe(401);
    }
    expect((await eve.me()).workspaces).toEqual([]);
  });

  it('admits people through an invite, and lets the owner remove them', async () => {
    const [alice, bob] = [await guest(), await guest('Bob')];
    const { id } = await alice.createWorkspace();
    await alice.invite(id, bob);
    const members = await bob.json<WorkspaceMember[]>('GET', `/api/workspaces/${id}/members`);
    expect(members.map((m) => [m.name, m.isOwner])).toEqual([
      ['Alice', true],
      ['Bob', false],
    ]);

    const remove = (by: Browser, whom: Browser) =>
      by.request('DELETE', `/api/workspaces/${id}/members/${whom.user.id}`);
    expect((await remove(bob, alice)).status).toBe(403);
    expect((await remove(alice, alice)).status).toBe(403);
    expect((await bob.request('DELETE', `/api/workspaces/${id}`)).status).toBe(403);
    expect((await remove(alice, bob)).status).toBe(204);
    expect((await bob.me()).workspaces).toEqual([]);
  });

  it('shows an invite before accepting it, and rejects unknown ones', async () => {
    const alice = await guest();
    const { id } = await alice.createWorkspace('Docs');
    const { url } = await alice.json<{ url: string }>('POST', `/api/workspaces/${id}/invites`);
    expect(url.startsWith(`${ORIGIN}/invite/`)).toBe(true);
    const visitor = new Browser(server.port);
    const token = url.split('/').at(-1)!;
    expect(await visitor.json('GET', `/api/invites/${token}`)).toEqual({
      workspaceId: id,
      workspaceName: 'Docs',
    });
    expect((await visitor.request('POST', `/api/invites/${token}/accept`)).status).toBe(401);
    expect((await visitor.request('GET', '/api/invites/unknown')).status).toBe(404);
  });

  it('expires guest workspaces', async () => {
    const alice = await guest();
    const { id } = await alice.createWorkspace();
    const db = new pg.Client({ connectionString: database });
    await db.connect();
    await db.query("UPDATE workspaces SET expires_at = now() - interval '1 second' WHERE id = $1", [
      id,
    ]);
    await db.end();
    expect((await alice.me()).workspaces).toEqual([]);
    expect((await alice.request('GET', `/api/workspaces/${id}/members`)).status).toBe(404);
  });
});

it('limits guest sessions per address', async () => {
  const browser = new Browser(server.port);
  let status = 0;
  for (let i = 0; i < 25; i++) {
    status = (await browser.request('POST', '/api/auth/guest', { name: 'Bot' })).status;
  }
  expect(status).toBe(429);
});
