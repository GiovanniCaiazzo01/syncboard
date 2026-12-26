import type { SyncStatus } from '@syncboard/sync';
import { cx } from './controls.tsx';

/**
 * The two copies of your work: this device behind, the server in front. A copy
 * is solid when it is up to date there, and outlined when it is not.
 */
export function SyncMark({ status, className }: { status: SyncStatus; className?: string }) {
  const color = {
    synced: 'text-synced',
    syncing: 'text-soft',
    saved_locally: 'text-local',
    offline: 'text-soft',
    error: 'text-danger',
  }[status];
  const server = status === 'synced';
  const device = status === 'saved_locally' || server;
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={cx('size-4 shrink-0', color, className)}>
      <rect
        x="1.75"
        y="1.75"
        width="8"
        height="8"
        rx="1.75"
        fill="currentColor"
        fillOpacity={device ? 0.45 : 0}
        stroke="currentColor"
        strokeWidth="1.5"
        className="transition-[fill-opacity] duration-200"
      />
      <rect
        x="6.25"
        y="6.25"
        width="8"
        height="8"
        rx="1.75"
        fill={server ? 'currentColor' : 'var(--color-canvas)'}
        stroke="currentColor"
        strokeWidth="1.5"
        {...(status === 'offline' || status === 'saved_locally'
          ? { strokeDasharray: '2 1.7' }
          : {})}
        className={status === 'syncing' ? 'animate-pulse' : ''}
      />
      {status === 'error' && (
        <path
          d="M10.25 8.4v2.2M10.25 12.2v.1"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden className={cx('size-5 shrink-0', className)}>
      <rect
        x="1.75"
        y="1.75"
        width="8"
        height="8"
        rx="1.75"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <rect x="5.5" y="5.5" width="9.5" height="9.5" rx="2" fill="var(--color-synced)" />
    </svg>
  );
}
