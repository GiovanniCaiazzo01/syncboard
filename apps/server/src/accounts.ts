import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { SessionUser, WorkspaceMember, WorkspaceSummary } from './api-types.ts';

const SESSION_DAYS = 30;
const INVITE_DAYS = 7;
const GUEST_WORKSPACE_DAYS = 7;
const MAX_WORKSPACES_PER_USER = 50;

export interface GitHubProfile {
  id: number;
  name: string;
  avatarUrl: string | null;
}

export class LimitError extends Error {}

/** Tokens are stored hashed, so a leaked database does not contain usable ones. */
const newToken = () => randomBytes(32).toString('base64url');
const hash = (token: string) => createHash('sha256').update(token).digest();

/** Users, sessions, workspaces and who may enter them. */
export class Accounts {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  // --- sessions ------------------------------------------------------------

  async createGuest(name: string): Promise<{ token: string; user: SessionUser }> {
    const id = randomUUID();
    await this.pool.query('INSERT INTO users (id, name) VALUES ($1, $2)', [id, name]);
    return {
      token: await this.createSession(this.pool, id),
      user: { id, name, avatarUrl: null, isGuest: true },
    };
  }

  /** Signs in with GitHub. A guest who does so keeps their workspaces. */
  async signInWithGitHub(profile: GitHubProfile, guest: SessionUser | null): Promise<string> {
    return this.transaction(async (client) => {
      // Serializes two first sign-ins of the same account.
      await client.query('SELECT pg_advisory_xact_lock(1, hashtext($1))', [String(profile.id)]);
      const existing = await client.query<{ id: string }>(
        'SELECT id FROM users WHERE github_id = $1',
        [profile.id],
      );
      const id = existing.rows[0]?.id ?? guest?.id ?? randomUUID();
      await client.query(
        `INSERT INTO users (id, github_id, name, avatar_url) VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET github_id = $2, name = $3, avatar_url = $4`,
        [id, profile.id, profile.name, profile.avatarUrl],
      );
      if (guest && guest.id !== id) {
        await client.query(
          `INSERT INTO memberships (workspace_id, user_id, is_owner)
           SELECT workspace_id, $1, is_owner FROM memberships WHERE user_id = $2
           ON CONFLICT (workspace_id, user_id)
           DO UPDATE SET is_owner = memberships.is_owner OR excluded.is_owner`,
          [id, guest.id],
        );
        await client.query('DELETE FROM users WHERE id = $1', [guest.id]);
      }
      await client.query(
        `UPDATE workspaces SET expires_at = NULL
         WHERE id IN (SELECT workspace_id FROM memberships WHERE user_id = $1 AND is_owner)`,
        [id],
      );
      return this.createSession(client, id);
    });
  }

  async findSession(token: string): Promise<SessionUser | null> {
    const { rows } = await this.pool.query<SessionUser>(
      `SELECT u.id, u.name, u.avatar_url AS "avatarUrl", u.github_id IS NULL AS "isGuest"
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hash(token)],
    );
    return rows[0] ?? null;
  }

  async endSession(token: string): Promise<void> {
    await this.pool.query('DELETE FROM sessions WHERE token_hash = $1', [hash(token)]);
  }

  // --- workspaces ----------------------------------------------------------

  async createWorkspace(user: SessionUser, name: string): Promise<WorkspaceSummary> {
    return this.transaction(async (client) => {
      const { rows } = await client.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM memberships WHERE user_id = $1 AND is_owner',
        [user.id],
      );
      if (rows[0]!.count >= MAX_WORKSPACES_PER_USER) throw new LimitError('Too many workspaces');
      const id = randomUUID();
      const created = await client.query<{ expires_at: Date | null }>(
        `INSERT INTO workspaces (id, name, expires_at)
         VALUES ($1, $2, CASE WHEN $3 THEN now() + make_interval(days => $4) END)
         RETURNING expires_at`,
        [id, name, user.isGuest, GUEST_WORKSPACE_DAYS],
      );
      await client.query(
        'INSERT INTO memberships (workspace_id, user_id, is_owner) VALUES ($1, $2, true)',
        [id, user.id],
      );
      const expiresAt = created.rows[0]!.expires_at?.toISOString() ?? null;
      return { id, name, isOwner: true, expiresAt };
    });
  }

  async listWorkspaces(userId: string): Promise<WorkspaceSummary[]> {
    const { rows } = await this.pool.query<{
      id: string;
      name: string;
      is_owner: boolean;
      expires_at: Date | null;
    }>(
      `SELECT w.id, w.name, m.is_owner, w.expires_at
       FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.user_id = $1 AND (w.expires_at IS NULL OR w.expires_at > now())
       ORDER BY w.created_at, w.id`,
      [userId],
    );
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      isOwner: row.is_owner,
      expiresAt: row.expires_at?.toISOString() ?? null,
    }));
  }

  /** null when the user is not a member, or the workspace does not exist. */
  async getMembership(workspaceId: string, userId: string): Promise<{ isOwner: boolean } | null> {
    const { rows } = await this.pool.query<{ isOwner: boolean }>(
      `SELECT m.is_owner AS "isOwner"
       FROM memberships m JOIN workspaces w ON w.id = m.workspace_id
       WHERE m.workspace_id = $1 AND m.user_id = $2
         AND (w.expires_at IS NULL OR w.expires_at > now())`,
      [workspaceId, userId],
    );
    return rows[0] ?? null;
  }

  async listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    const { rows } = await this.pool.query<WorkspaceMember>(
      `SELECT u.id, u.name, u.avatar_url AS "avatarUrl", m.is_owner AS "isOwner"
       FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1 ORDER BY m.joined_at, u.id`,
      [workspaceId],
    );
    return rows;
  }

  async removeMember(workspaceId: string, userId: string): Promise<void> {
    await this.pool.query('DELETE FROM memberships WHERE workspace_id = $1 AND user_id = $2', [
      workspaceId,
      userId,
    ]);
  }

  async deleteWorkspace(workspaceId: string): Promise<void> {
    await this.pool.query('DELETE FROM workspaces WHERE id = $1', [workspaceId]);
  }

  // --- invites -------------------------------------------------------------

  async createInvite(workspaceId: string): Promise<string> {
    const token = newToken();
    await this.pool.query(
      `INSERT INTO invites (token_hash, workspace_id, expires_at)
       VALUES ($1, $2, now() + make_interval(days => $3))`,
      [hash(token), workspaceId, INVITE_DAYS],
    );
    return token;
  }

  async findInvite(token: string): Promise<{ workspaceId: string; workspaceName: string } | null> {
    const { rows } = await this.pool.query<{ workspaceId: string; workspaceName: string }>(
      `SELECT w.id AS "workspaceId", w.name AS "workspaceName"
       FROM invites i JOIN workspaces w ON w.id = i.workspace_id
       WHERE i.token_hash = $1 AND i.expires_at > now()
         AND (w.expires_at IS NULL OR w.expires_at > now())`,
      [hash(token)],
    );
    return rows[0] ?? null;
  }

  async acceptInvite(token: string, userId: string): Promise<string | null> {
    const invite = await this.findInvite(token);
    if (!invite) return null;
    await this.pool.query(
      'INSERT INTO memberships (workspace_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [invite.workspaceId, userId],
    );
    return invite.workspaceId;
  }

  // --- maintenance ---------------------------------------------------------

  async deleteExpired(): Promise<void> {
    await this.pool.query('DELETE FROM workspaces WHERE expires_at < now()');
    await this.pool.query('DELETE FROM invites WHERE expires_at < now()');
    await this.pool.query('DELETE FROM sessions WHERE expires_at < now()');
    await this.pool.query(
      `DELETE FROM users u WHERE github_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id)`,
    );
  }

  private async createSession(db: Pool | PoolClient, userId: string): Promise<string> {
    const token = newToken();
    await db.query(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + make_interval(days => $3))`,
      [hash(token), userId, SESSION_DAYS],
    );
    return token;
  }

  private async transaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await run(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}
