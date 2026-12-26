import { parseDocName } from '@syncboard/domain';
import type { DocStore } from '@syncboard/sync';
import type { Pool } from 'pg';

export class PgDocStore implements DocStore {
  private readonly pool: Pool;

  constructor(pool: Pool) {
    this.pool = pool;
  }

  async load(doc: string): Promise<{ updates: Uint8Array[] }> {
    const { rows } = await this.pool.query<{ data: Buffer }>(
      'SELECT data FROM document_updates WHERE doc = $1 ORDER BY id',
      [doc],
    );
    return { updates: rows.map((row) => new Uint8Array(row.data)) };
  }

  async append(doc: string, updates: Uint8Array[]): Promise<void> {
    // One statement, so it is atomic without an explicit transaction.
    await this.pool.query(
      `INSERT INTO document_updates (workspace_id, doc, data)
       SELECT $1, $2, data FROM unnest($3::bytea[]) WITH ORDINALITY AS u (data, position)
       ORDER BY position`,
      [workspaceOf(doc), doc, updates.map(toBuffer)],
    );
  }

  async compact(doc: string, state: Uint8Array): Promise<void> {
    // Also one statement. DELETE sees the snapshot from before the INSERT.
    await this.pool.query(
      `WITH old AS (DELETE FROM document_updates WHERE doc = $2)
       INSERT INTO document_updates (workspace_id, doc, data) VALUES ($1, $2, $3)`,
      [workspaceOf(doc), doc, toBuffer(state)],
    );
  }
}

const toBuffer = (data: Uint8Array): Buffer =>
  Buffer.from(data.buffer, data.byteOffset, data.byteLength);

function workspaceOf(doc: string): string {
  const parsed = parseDocName(doc);
  if (!parsed) throw new Error('Invalid document name');
  return parsed.workspaceId;
}
