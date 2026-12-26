import pg from 'pg';

/** Arbitrary, but must stay the same in every version of the server. */
const LOCK_ID = 7_301_994;

/**
 * Each document has one authoritative copy in server memory, so two servers
 * writing to one database would compact each other's data away. The lock belongs
 * to a dedicated connection: if that drops, another server may take over, and
 * `onLost` must stop this one immediately.
 */
export async function acquireWriterLock(
  connectionString: string,
  options: { waitMs: number; onLost: () => void },
): Promise<() => Promise<void>> {
  const client = new pg.Client({ connectionString, keepAlive: true });
  let released = false;
  const lost = () => {
    if (!released) options.onLost();
    released = true;
  };
  await client.connect();

  const deadline = Date.now() + options.waitMs;
  for (;;) {
    const { rows } = await client.query<{ ok: boolean }>('SELECT pg_try_advisory_lock($1) AS ok', [
      LOCK_ID,
    ]);
    if (rows[0]?.ok) break;
    if (Date.now() >= deadline) {
      await client.end();
      throw new Error('Another Syncboard server is using this database');
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  client.on('error', lost);
  client.on('end', lost);
  return async () => {
    released = true;
    await client.end();
  };
}
