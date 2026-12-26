import type { ErrorCode } from '../protocol.ts';

export type ConnectionState = 'offline' | 'connecting' | 'online';

/** The facts. Everything shown to the user is derived from these. */
export interface SyncFacts {
  connection: ConnectionState;
  /** Local changes whose IndexedDB transaction has not completed. */
  unsaved: boolean;
  /** Changes on this device that the server has not confirmed as durable. */
  unsynced: boolean;
  /** Every open document has received the server's state on this connection. */
  caughtUp: boolean;
  error: SyncErrorCode | null;
}

export type SyncErrorCode = ErrorCode | 'storage_failed';

export type SyncStatus = 'synced' | 'syncing' | 'saved_locally' | 'offline' | 'error';

export function deriveStatus(facts: SyncFacts): SyncStatus {
  if (facts.error) return 'error';
  if (facts.connection === 'online') {
    return facts.caughtUp && !facts.unsynced && !facts.unsaved ? 'synced' : 'syncing';
  }
  if (facts.unsaved) return 'syncing';
  return facts.unsynced ? 'saved_locally' : 'offline';
}
