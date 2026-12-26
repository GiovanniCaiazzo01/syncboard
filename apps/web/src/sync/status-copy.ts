import type { SyncErrorCode, SyncSnapshot, SyncStatus } from '@syncboard/sync';

export const STATUS_LABEL: Record<SyncStatus, string> = {
  synced: 'Synced',
  syncing: 'Syncing',
  saved_locally: 'Saved on this device',
  offline: 'Offline',
  error: 'Sync problem',
};

const ERROR_TEXT: Record<SyncErrorCode, string> = {
  unauthenticated: 'You are signed out. Sign in again to sync your changes.',
  forbidden: 'You no longer have access to this workspace.',
  version_mismatch: 'A new version of Syncboard is available. Reload to keep syncing.',
  too_large: 'Your changes are too large to send in one go.',
  rate_limited: 'Too many changes at once. Syncing resumes shortly.',
  limit_reached: 'This workspace has reached its size limit.',
  bad_message: 'The server could not read the last change. Retrying.',
  unavailable: 'The server cannot open this workspace right now.',
  storage_failed:
    'This browser is not saving changes. Stay online until they are synced, or free up disk space.',
};

export function describeStatus({ status, error, unsynced }: SyncSnapshot): string {
  switch (status) {
    case 'error':
      return error ? ERROR_TEXT[error] : 'Something went wrong.';
    case 'synced':
      return 'Every change is stored on the server.';
    case 'syncing':
      return unsynced ? 'Sending your changes to the server.' : 'Catching up with the server.';
    case 'saved_locally':
      return 'Your changes are safe on this device and will sync when you reconnect.';
    case 'offline':
      return 'You can keep working. Changes sync when you reconnect.';
  }
}
