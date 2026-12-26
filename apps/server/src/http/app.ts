import { createHash, randomBytes } from 'node:crypto';
import { getConnInfo } from '@hono/node-server/conninfo';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import { LimitError, type Accounts } from '../accounts.ts';
import type { InviteResponse, MeResponse, SessionUser } from '../api-types.ts';
import type { GitHubOAuth } from './github.ts';
import { RateLimiter } from './rate-limit.ts';

/** Names a sign-in without revealing its token. */
export const sessionKey = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

export const SESSION_COOKIE = 'syncboard_session';
const STATE_COOKIE = 'syncboard_oauth';

export interface AppOptions {
  accounts: Accounts;
  publicOrigin: string;
  github: GitHubOAuth | null;
  trustProxy: boolean;
  guestLimitPerHour: number;
  /** Ends live connections of a user, or of everybody (`null`), to a workspace. */
  revoke(workspaceId: string, userId: string | null): void;
  /** Ends live connections of one sign-in. */
  endSession(key: string): void;
  isHealthy(): Promise<boolean>;
}

type Env = { Variables: { user: SessionUser } };

const name = z.string().trim().min(1).max(80);
const uuid = z.uuid();

export function createApp(options: AppOptions): Hono<Env> {
  const { accounts, publicOrigin } = options;
  const secure = publicOrigin.startsWith('https:');
  const guestLimiter = new RateLimiter(options.guestLimitPerHour, 60 * 60 * 1000);
  const app = new Hono<Env>();

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https://avatars.githubusercontent.com'],
        // Inline style attributes are how drag previews and carets are positioned.
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'", publicOrigin.replace(/^http/, 'ws')],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
      },
      strictTransportSecurity: secure ? 'max-age=31536000' : false,
    }),
  );

  // Cookies are SameSite=Lax; checking the origin as well covers the rest of CSRF.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET' && c.req.header('origin') !== publicOrigin) {
      throw new HTTPException(403, { message: 'Wrong origin' });
    }
    c.header('cache-control', 'no-store');
    await next();
  });

  const currentUser = async (c: Context): Promise<SessionUser | null> => {
    const token = getCookie(c, SESSION_COOKIE);
    return token ? accounts.findSession(token) : null;
  };

  const startSession = (c: Context, token: string) =>
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      secure,
      sameSite: 'Lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    });

  const signedIn = createMiddleware<Env>(async (c, next) => {
    const user = await currentUser(c);
    if (!user) throw new HTTPException(401, { message: 'Sign in first' });
    c.set('user', user);
    await next();
  });

  /** Members only. Outsiders get the same answer as for a missing workspace. */
  const membership = async (c: Context<Env>) => {
    const id = uuid.safeParse(c.req.param('id'));
    const found = id.success ? await accounts.getMembership(id.data, c.var.user.id) : null;
    if (!id.success || !found) throw new HTTPException(404, { message: 'Workspace not found' });
    return { workspaceId: id.data, isOwner: found.isOwner };
  };

  app.get('/healthz', async (c) =>
    (await options.isHealthy()) ? c.text('ok') : c.text('unavailable', 503),
  );

  app.get('/api/me', async (c) => {
    const user = await currentUser(c);
    return c.json<MeResponse>({
      user,
      workspaces: user ? await accounts.listWorkspaces(user.id) : [],
      githubEnabled: options.github !== null,
    });
  });

  // --- signing in and out ----------------------------------------------------

  app.post('/api/auth/guest', async (c) => {
    if (!guestLimiter.allow(clientAddress(c, options.trustProxy))) {
      throw new HTTPException(429, { message: 'Too many guest sessions. Try again later.' });
    }
    const body = await parseBody(c, z.object({ name }));
    const { token, user } = await accounts.createGuest(body.name);
    startSession(c, token);
    return c.json(user, 201);
  });

  app.post('/api/auth/logout', async (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) {
      await accounts.endSession(token);
      options.endSession(sessionKey(token));
    }
    deleteCookie(c, SESSION_COOKIE, { path: '/' });
    return c.body(null, 204);
  });

  app.get('/api/auth/github', (c) => {
    if (!options.github) throw new HTTPException(404, { message: 'GitHub sign-in is not set up' });
    const state = randomBytes(16).toString('base64url');
    // The path travels in the cookie, not in the URL, so a crafted link cannot set it.
    const returnTo = safePath(c.req.query('returnTo'));
    setCookie(c, STATE_COOKIE, `${state}:${returnTo}`, {
      httpOnly: true,
      secure,
      sameSite: 'Lax',
      path: '/api/auth',
      maxAge: 600,
    });
    return c.redirect(options.github.authorizeUrl(state));
  });

  app.get('/api/auth/github/callback', async (c) => {
    const cookie = getCookie(c, STATE_COOKIE) ?? '';
    deleteCookie(c, STATE_COOKIE, { path: '/api/auth' });
    const separator = cookie.indexOf(':');
    const state = cookie.slice(0, Math.max(0, separator));
    const code = c.req.query('code');
    if (!options.github || !code || state === '' || state !== c.req.query('state')) {
      return c.redirect('/?error=signin');
    }
    let profile;
    try {
      profile = await options.github.fetchProfile(code);
    } catch (error) {
      console.error('GitHub sign-in failed', error);
      return c.redirect('/?error=signin');
    }
    const user = await currentUser(c);
    const token = await accounts.signInWithGitHub(profile, user?.isGuest ? user : null);
    startSession(c, token);
    return c.redirect(safePath(cookie.slice(separator + 1)));
  });

  // --- workspaces ------------------------------------------------------------

  app.post('/api/workspaces', signedIn, async (c) => {
    const body = await parseBody(c, z.object({ name }));
    try {
      return c.json(await accounts.createWorkspace(c.var.user, body.name), 201);
    } catch (error) {
      if (error instanceof LimitError) throw new HTTPException(409, { message: error.message });
      throw error;
    }
  });

  app.delete('/api/workspaces/:id', signedIn, async (c) => {
    const { workspaceId, isOwner } = await membership(c);
    if (!isOwner) throw new HTTPException(403, { message: 'Only the owner can do this' });
    await accounts.deleteWorkspace(workspaceId);
    options.revoke(workspaceId, null);
    return c.body(null, 204);
  });

  app.get('/api/workspaces/:id/members', signedIn, async (c) => {
    const { workspaceId } = await membership(c);
    return c.json(await accounts.listMembers(workspaceId));
  });

  app.delete('/api/workspaces/:id/members/:userId', signedIn, async (c) => {
    const { workspaceId, isOwner } = await membership(c);
    const userId = uuid.safeParse(c.req.param('userId'));
    if (!userId.success) throw new HTTPException(400, { message: 'Invalid user' });
    const isSelf = userId.data === c.var.user.id;
    if (isOwner === isSelf) {
      // Owners remove others; members remove themselves. An owner who left would
      // leave a workspace nobody can delete.
      const message = isOwner ? 'Owners cannot leave' : 'Only the owner can do this';
      throw new HTTPException(403, { message });
    }
    await accounts.removeMember(workspaceId, userId.data);
    options.revoke(workspaceId, userId.data);
    return c.body(null, 204);
  });

  app.post('/api/workspaces/:id/invites', signedIn, async (c) => {
    const { workspaceId } = await membership(c);
    const token = await accounts.createInvite(workspaceId);
    return c.json({ url: `${publicOrigin}/invite/${token}` }, 201);
  });

  app.get('/api/invites/:token', async (c) => {
    const invite = await accounts.findInvite(c.req.param('token'));
    if (!invite) throw new HTTPException(404, { message: 'This invite is invalid or expired' });
    return c.json<InviteResponse>(invite);
  });

  app.post('/api/invites/:token/accept', signedIn, async (c) => {
    const workspaceId = await accounts.acceptInvite(c.req.param('token'), c.var.user.id);
    if (!workspaceId) {
      throw new HTTPException(404, { message: 'This invite is invalid or expired' });
    }
    return c.json({ workspaceId });
  });

  app.all('/api/*', (c) => c.json({ message: 'Not found' }, 404));

  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ message: error.message }, error.status);
    console.error(error);
    return c.json({ message: 'Something went wrong' }, 500);
  });

  return app;
}

async function parseBody<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const text = await c.req.text();
  if (text.length > 10_000) throw new HTTPException(413, { message: 'Request too large' });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HTTPException(400, { message: 'Invalid JSON' });
  }
  const result = schema.safeParse(json);
  if (!result.success) throw new HTTPException(400, { message: z.prettifyError(result.error) });
  return result.data;
}

/** Only paths on this site: anything else would be an open redirect. */
function safePath(path: string | undefined): string {
  return path && /^\/(?![/\\])[\w\-/]*$/.test(path) ? path : '/';
}

function clientAddress(c: Context, trustProxy: boolean): string {
  const forwarded = trustProxy ? c.req.header('x-forwarded-for') : undefined;
  // The last entry was added by our own proxy; earlier ones can be forged.
  return forwarded?.split(',').at(-1)?.trim() ?? getConnInfo(c).remote.address ?? 'unknown';
}
