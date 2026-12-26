import { parseDocName } from '@syncboard/domain';
import type { SyncServerOptions } from '@syncboard/sync';
import type { Pool } from 'pg';
import type { Accounts } from './accounts.ts';

const MAX_DOCUMENTS = 500;
const MAX_WORKSPACE_BYTES = 100 * 1024 * 1024;

export function documentAccess(pool: Pool, accounts: Accounts): SyncServerOptions['authorize'] {
  return async (userId, name) => {
    const doc = parseDocName(name);
    if (!doc || !(await accounts.getMembership(doc.workspaceId, userId))) return 'forbidden';

    const { rows } = await pool.query<{ documents: number; bytes: number; known: boolean }>(
      `SELECT count(DISTINCT doc)::int AS documents,
              coalesce(sum(length(data)), 0)::float8 AS bytes,
              coalesce(bool_or(doc = $2), false) AS known
       FROM document_updates WHERE workspace_id = $1`,
      [doc.workspaceId, name],
    );
    const usage = rows[0]!;
    if (usage.bytes > MAX_WORKSPACE_BYTES) return 'limit_reached';
    if (!usage.known && usage.documents >= MAX_DOCUMENTS) return 'limit_reached';
    return 'ok';
  };
}
