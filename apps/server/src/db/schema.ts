import type { Pool } from 'pg';

/**
 * Applied in order, once each. Never edit an entry that has been released:
 * append a new one.
 */
const VERSIONS: string[] = [
  `
  CREATE TABLE users (
    id          uuid PRIMARY KEY,
    github_id   bigint UNIQUE,
    name        text NOT NULL,
    avatar_url  text,
    created_at  timestamptz NOT NULL DEFAULT now()
  );

  CREATE TABLE sessions (
    token_hash  bytea PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at  timestamptz NOT NULL
  );
  CREATE INDEX sessions_user ON sessions (user_id);

  CREATE TABLE workspaces (
    id          uuid PRIMARY KEY,
    name        text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    -- Set for workspaces created by guests.
    expires_at  timestamptz
  );

  CREATE TABLE memberships (
    workspace_id  uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    user_id       uuid NOT NULL REFERENCES users ON DELETE CASCADE,
    is_owner      boolean NOT NULL DEFAULT false,
    joined_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
  );
  CREATE INDEX memberships_user ON memberships (user_id);

  CREATE TABLE invites (
    token_hash    bytea PRIMARY KEY,
    workspace_id  uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    expires_at    timestamptz NOT NULL
  );

  -- Yjs updates. Compaction replaces a document's rows with a single one.
  CREATE TABLE document_updates (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    workspace_id  uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
    doc           text NOT NULL,
    data          bytea NOT NULL
  );
  CREATE INDEX document_updates_doc ON document_updates (doc);
  CREATE INDEX document_updates_workspace ON document_updates (workspace_id);
  `,
];

export async function applySchema(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('CREATE TABLE IF NOT EXISTS schema_version (version integer NOT NULL)');
    await client.query('LOCK TABLE schema_version IN EXCLUSIVE MODE');
    const { rows } = await client.query<{ version: number | null }>(
      'SELECT max(version) AS version FROM schema_version',
    );
    for (let version = rows[0]?.version ?? 0; version < VERSIONS.length; version++) {
      await client.query(VERSIONS[version]!);
      await client.query('INSERT INTO schema_version VALUES ($1)', [version + 1]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
