import type { SyncEvent } from '@syncboard/sync';
import { ArrowDownLeft, ArrowUpRight, Dot, X } from 'lucide-react';
import { Switch } from 'radix-ui';
import { useStore } from '../lib/store.ts';
import { IconButton, cx } from '../ui/controls.tsx';
import { useCollaborators, useSyncSnapshot, useWorkspace } from './hooks.ts';
import { describeStatus } from './status-copy.ts';
import { SyncStatusLabel } from './sync-status.tsx';

const time = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  fractionalSecondDigits: 3,
});

export const formatBytes = (bytes: number): string =>
  bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} kB`;

export function OfflineSwitch({ label }: { label: string }) {
  const workspace = useWorkspace();
  const offline = useStore(workspace.simulatedOffline);
  return (
    <label className="flex cursor-pointer items-center gap-2 select-none">
      <Switch.Root
        checked={!offline}
        onCheckedChange={(online) => workspace.setOffline(!online)}
        className="relative h-[1.125rem] w-8 shrink-0 cursor-pointer rounded-full bg-line-strong transition-colors duration-150 data-[state=checked]:bg-synced"
      >
        <Switch.Thumb className="block size-3.5 translate-x-0.5 rounded-full bg-white transition-transform duration-150 ease-out data-[state=checked]:translate-x-4" />
      </Switch.Root>
      {label}
    </label>
  );
}

/** Shows what the sync engine is doing, for the curious and for debugging. */
export function Inspector({ onClose }: { onClose: () => void }) {
  const snapshot = useSyncSnapshot();
  const collaborators = useCollaborators();
  const facts: [string, string][] = [
    [
      'Server connection',
      { online: 'Open', connecting: 'Connecting', offline: 'Closed' }[snapshot.connection],
    ],
    ['This device', snapshot.unsaved ? 'Writing' : 'Everything written'],
    ['Server', snapshot.unsynced ? 'Waiting for confirmation' : 'Nothing pending'],
    ['Batches in flight', String(snapshot.pendingBatches)],
    ['People here', String(collaborators.length + 1)],
    ['Sent', formatBytes(snapshot.bytesOut)],
    ['Received', formatBytes(snapshot.bytesIn)],
    ['Reconnections', String(snapshot.reconnects)],
  ];
  return (
    <aside
      aria-label="Sync Inspector"
      onKeyDown={(event) => event.key === 'Escape' && onClose()}
      className="flex w-full animate-panel flex-col border-line bg-side max-lg:absolute max-lg:inset-0 max-lg:z-30 lg:w-84 lg:shrink-0 lg:border-l"
    >
      <div className="flex items-center py-2 pr-2 pl-4">
        <h2 className="flex-1 font-semibold">Sync Inspector</h2>
        <IconButton label="Close Sync Inspector" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>
      <div className="px-4 pb-4">
        <SyncStatusLabel status={snapshot.status} className="font-medium" />
        <p className="mt-1 mb-3 text-soft">{describeStatus(snapshot)}</p>
        <OfflineSwitch label="Network" />
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 border-y border-line px-4 py-3">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-soft">{name}</dt>
            <dd className="text-right tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <h3 className="px-4 pt-3 pb-1 font-semibold">Messages</h3>
      <EventLog events={snapshot.events} className="flex-1" />
    </aside>
  );
}

export function EventLog({
  events,
  className,
}: {
  events: readonly SyncEvent[];
  className?: string;
}) {
  return (
    // Focusable, so that it can be scrolled with the keyboard.
    <div
      tabIndex={0}
      role="log"
      aria-live="off"
      aria-label="Sync messages"
      className={cx(
        'min-h-0 overflow-y-auto px-4 pb-3 font-mono text-xs leading-5 -outline-offset-2',
        className,
      )}
    >
      <table className="w-full">
        <thead className="sr-only">
          <tr>
            <th>Time</th>
            <th>Message</th>
            <th>Size</th>
          </tr>
        </thead>
        <tbody>
          {events
            .slice(-80)
            .toReversed()
            .map((event) => (
              <tr key={event.id}>
                <td className="w-0 pr-2 whitespace-nowrap text-soft">{time.format(event.at)}</td>
                <td className="whitespace-nowrap">
                  <DirectionIcon direction={event.direction} />
                  {event.type}
                </td>
                <td className="text-right whitespace-nowrap text-soft">
                  {event.bytes > 0 && formatBytes(event.bytes)}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

function DirectionIcon({ direction }: { direction: SyncEvent['direction'] }) {
  const Icon = { in: ArrowDownLeft, out: ArrowUpRight, local: Dot }[direction];
  const label = { in: 'received', out: 'sent', local: 'connection' }[direction];
  return <Icon size={12} aria-label={label} className="mr-1.5 inline text-soft" />;
}
