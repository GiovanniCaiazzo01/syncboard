import { useState } from 'react';
import type { SyncSnapshot } from '@syncboard/sync';
import { SyncMark } from '../ui/sync-mark.tsx';
import { cx } from '../ui/controls.tsx';
import { STATUS_LABEL } from './status-copy.ts';

export function SyncStatusLabel(props: { status: SyncSnapshot['status']; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5', props.className)}>
      <SyncMark status={props.status} />
      <span data-testid="sync-status" data-status={props.status}>
        {STATUS_LABEL[props.status]}
      </span>
    </span>
  );
}

/**
 * For screen readers. "Syncing" and "Synced" alternate with every edit, so only
 * losing the connection, problems, and the recovery from them are announced.
 */
export function SyncAnnouncer({ status }: { status: SyncSnapshot['status'] }) {
  const [state, setState] = useState({ status, troubled: false, text: '' });
  if (status !== state.status) {
    const trouble = status === 'offline' || status === 'saved_locally' || status === 'error';
    const recovered = state.troubled && status === 'synced';
    setState({
      status,
      troubled: trouble || (state.troubled && !recovered),
      text: trouble || recovered ? STATUS_LABEL[status] : state.text,
    });
  }
  return (
    <p role="status" className="sr-only">
      {state.text}
    </p>
  );
}
