import type { TaskStatus } from '@syncboard/domain';

export const STATUS_NAME: Record<TaskStatus, string> = {
  todo: 'Todo',
  in_progress: 'In progress',
  done: 'Done',
};

export function StatusIcon({ status }: { status: TaskStatus }) {
  return (
    <svg viewBox="0 0 14 14" aria-hidden className="size-3.5 shrink-0">
      <circle
        cx="7"
        cy="7"
        r="5.75"
        fill={status === 'done' ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.5"
        className={
          status === 'todo' ? 'text-soft' : status === 'done' ? 'text-synced' : 'text-local'
        }
      />
      {status === 'in_progress' && (
        <path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" className="text-local" />
      )}
      {status === 'done' && (
        <path
          d="m4.6 7.1 1.7 1.7 3.2-3.5"
          fill="none"
          stroke="var(--color-canvas)"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}
