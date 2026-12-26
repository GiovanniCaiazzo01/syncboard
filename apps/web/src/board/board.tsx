import { TASK_STATUSES, type Task, type TaskStatus } from '@syncboard/domain';
import { Check, Ellipsis, Plus, Trash2 } from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { useTasks, useWorkspace } from '../sync/hooks.ts';
import { cx, menuContent, menuItem } from '../ui/controls.tsx';
import { showToast } from '../ui/toasts.tsx';
import { STATUS_NAME, StatusIcon } from './status-icon.tsx';

/** Marks our own drags, so that a dropped file or text is not taken for a task. */
const DRAG_TYPE = 'application/x-syncboard-task';

export function Board({
  compact = false,
  selectedId = null,
  onOpen,
}: {
  /** For the narrow panes of the demo. */
  compact?: boolean;
  selectedId?: string | null;
  onOpen?: (id: string) => void;
}) {
  const { model } = useWorkspace();
  const tasks = useTasks();
  const [announcement, setAnnouncement] = useState('');
  const root = useRef<HTMLDivElement>(null);

  const columns = useMemo(() => {
    const result: Record<TaskStatus, Task[]> = { todo: [], in_progress: [], done: [] };
    // Newest first, next to the field that creates them.
    for (const task of tasks.toReversed()) result[task.status].push(task);
    return result;
  }, [tasks]);

  const move = useCallback(
    (id: string, status: TaskStatus) => {
      const task = model.getTask(id);
      if (!task || task.status === status) return;
      model.moveTask(id, status);
      setAnnouncement(`${task.title || 'Untitled task'} moved to ${STATUS_NAME[status]}`);
    },
    [model],
  );
  const remove = useCallback((id: string) => deleteTask(model, id), [model]);

  /** Arrow keys walk the board; 1, 2 and 3 move the focused task. */
  const onKeyDown = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    const id = target.dataset['task'];
    if (!id || event.metaKey || event.ctrlKey || event.altKey) return;
    const status = TASK_STATUSES[Number(event.key) - 1];
    if (status) {
      event.preventDefault();
      move(id, status);
      // The card is rendered again in another column.
      requestAnimationFrame(() => focusTask(root.current, id));
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      const next = neighbour(root.current, target, 1, 0) ?? neighbour(root.current, target, -1, 0);
      remove(id);
      next?.focus();
      return;
    }
    const step = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] }[
      event.key
    ];
    if (!step) return;
    event.preventDefault();
    neighbour(root.current, target, step[0]!, step[1]!)?.focus();
  };

  return (
    <>
      <div
        ref={root}
        onKeyDown={onKeyDown}
        className={cx(
          'grid h-full min-h-0',
          compact
            ? 'grid-cols-3'
            : 'snap-x snap-mandatory auto-cols-[minmax(17rem,1fr)] grid-flow-col overflow-x-auto max-sm:auto-cols-[86%]',
        )}
      >
        {TASK_STATUSES.map((status) => (
          <Column
            key={status}
            status={status}
            tasks={columns[status]}
            compact={compact}
            selectedId={selectedId}
            onOpen={onOpen}
            onMove={move}
            onDelete={remove}
          />
        ))}
      </div>
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </>
  );
}

export function deleteTask(model: ReturnType<typeof useWorkspace>['model'], id: string): void {
  const title = model.getTask(id)?.title || 'Untitled task';
  model.deleteTask(id);
  showToast({
    text: `Deleted “${title}”`,
    action: { label: 'Undo', run: () => model.restoreTask(id) },
  });
}

interface CardActions {
  onOpen: ((id: string) => void) | undefined;
  onMove: (id: string, status: TaskStatus) => void;
  onDelete: (id: string) => void;
}

function Column({
  status,
  tasks,
  compact,
  selectedId,
  ...actions
}: CardActions & {
  status: TaskStatus;
  tasks: Task[];
  compact: boolean;
  selectedId: string | null;
}) {
  const { user } = useWorkspace();
  const [isOver, setIsOver] = useState(false);

  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
    // Declares the column a drop target.
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setIsOver(true);
  };
  const onDragLeave = (event: DragEvent) => {
    // Also fires when moving between the cards inside.
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsOver(false);
  };
  const onDrop = (event: DragEvent) => {
    setIsOver(false);
    const id = event.dataTransfer.getData(DRAG_TYPE);
    if (!id) return;
    event.preventDefault();
    actions.onMove(id, status);
  };

  return (
    <section
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      // The demo shows two boards, and landmarks need distinct names.
      aria-label={compact ? `${STATUS_NAME[status]}, ${user.name}` : STATUS_NAME[status]}
      data-column={status}
      className={cx(
        'flex min-h-0 min-w-0 snap-start flex-col border-r border-line transition-colors duration-150 last:border-r-0',
        isOver && 'bg-select',
      )}
    >
      <h2
        className={cx(
          'flex items-center gap-2 pt-3 pb-2 font-semibold',
          compact ? 'px-2.5' : 'px-4',
        )}
      >
        <StatusIcon status={status} />
        <span className="truncate">{STATUS_NAME[status]}</span>
        <span className="font-normal text-soft tabular-nums">{tasks.length}</span>
      </h2>
      <NewTask status={status} compact={compact} />
      <ul
        className={cx('min-h-0 flex-1 overflow-y-auto pt-1 pb-6', compact ? 'px-1' : 'px-2')}
        aria-label={`${STATUS_NAME[status]} tasks`}
      >
        {tasks.map((task) => (
          <Card
            key={task.id}
            task={task}
            compact={compact}
            selected={task.id === selectedId}
            {...actions}
          />
        ))}
      </ul>
    </section>
  );
}

function NewTask({ status, compact }: { status: TaskStatus; compact: boolean }) {
  const { model, user } = useWorkspace();
  const [title, setTitle] = useState('');
  return (
    <form
      className={cx('pb-1', compact ? 'px-1' : 'px-2')}
      onSubmit={(event) => {
        event.preventDefault();
        if (title.trim() === '') return;
        model.createTask({ title, status, createdBy: user.id });
        setTitle('');
      }}
    >
      <label className="flex h-8 items-center gap-2 rounded-md px-2 text-soft hover:bg-hover focus-within:bg-raised focus-within:text-ink focus-within:outline-2 focus-within:outline-focus pointer-coarse:h-10">
        <Plus size={14} aria-hidden className="shrink-0" />
        <input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onKeyDown={(event) => event.key === 'Escape' && event.currentTarget.blur()}
          aria-label={`New task in ${STATUS_NAME[status]}`}
          data-new-task={status}
          placeholder="New task"
          maxLength={500}
          enterKeyHint="done"
          className="w-full min-w-0 bg-transparent outline-none"
        />
      </label>
    </form>
  );
}

const Card = memo(function Card({
  task,
  compact,
  selected,
  onOpen,
  onMove,
  onDelete,
}: CardActions & { task: Task; compact: boolean; selected: boolean }) {
  // Boards hold many cards and few menus are ever opened, so each is mounted on
  // first use. The same goes for dragging: the browser's own costs nothing per card.
  const [menuUsed, setMenuUsed] = useState(false);
  const title = task.title || 'Untitled task';
  return (
    <li
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, task.id);
        event.dataTransfer.effectAllowed = 'move';
        event.currentTarget.dataset['dragging'] = 'true';
      }}
      onDragEnd={(event) => delete event.currentTarget.dataset['dragging']}
      className={cx(
        // Long columns: the browser skips layout and paint of cards out of view.
        'group relative flex items-start rounded-md [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto]',
        selected ? 'bg-select' : 'hover:bg-hover',
        'data-dragging:opacity-40',
      )}
    >
      <button
        type="button"
        data-task={task.id}
        onClick={() => onOpen?.(task.id)}
        aria-keyshortcuts="1 2 3 Delete"
        className={cx(
          'min-w-0 flex-1 rounded-md py-2 text-left -outline-offset-2 wrap-anywhere',
          compact ? 'pl-2.5' : 'pl-2',
          task.status === 'done' && 'text-soft',
        )}
      >
        {title}
      </button>
      {menuUsed ? (
        <CardMenu task={task} title={title} onMove={onMove} onDelete={onDelete} />
      ) : (
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded="false"
          aria-label={`Actions for ${title}`}
          className={menuButton}
          onClick={() => setMenuUsed(true)}
        >
          <Ellipsis size={15} />
        </button>
      )}
    </li>
  );
});

const menuButton =
  'mt-1 mr-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-soft opacity-0 -outline-offset-2 group-hover:opacity-100 hover:bg-line hover:text-ink focus-visible:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100';

function CardMenu({
  task,
  title,
  onMove,
  onDelete,
}: Omit<CardActions, 'onOpen'> & { task: Task; title: string }) {
  return (
    <DropdownMenu.Root defaultOpen>
      <DropdownMenu.Trigger aria-label={`Actions for ${title}`} className={menuButton}>
        <Ellipsis size={15} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className={menuContent}
          align="end"
          sideOffset={4}
          collisionPadding={8}
        >
          <DropdownMenu.Label className="px-2 py-1 text-xs text-soft">Move to</DropdownMenu.Label>
          {TASK_STATUSES.map((option) => (
            <DropdownMenu.Item
              key={option}
              className={menuItem}
              disabled={option === task.status}
              onSelect={() => onMove(task.id, option)}
            >
              <StatusIcon status={option} />
              <span className="flex-1">{STATUS_NAME[option]}</span>
              {option === task.status && <Check size={14} />}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item
            className={cx(menuItem, 'text-danger')}
            onSelect={() => onDelete(task.id)}
          >
            <Trash2 size={14} />
            Delete
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function focusTask(root: HTMLElement | null, id: string): void {
  root?.querySelector<HTMLElement>(`[data-task="${CSS.escape(id)}"]`)?.focus();
}

/** The card `rows` below in the same column, or on the same row `columns` to the right. */
function neighbour(
  root: HTMLElement | null,
  from: HTMLElement,
  rows: number,
  columns: number,
): HTMLElement | null {
  const lists = [...(root?.querySelectorAll('[data-column]') ?? [])].map((column) => [
    ...column.querySelectorAll<HTMLElement>('[data-task]'),
  ]);
  const column = lists.findIndex((list) => list.includes(from));
  const row = lists[column]?.indexOf(from) ?? -1;
  if (rows !== 0) return lists[column]?.[row + rows] ?? null;
  for (let i = column + columns; i >= 0 && i < lists.length; i += columns) {
    const list = lists[i]!;
    if (list.length > 0) return list[Math.min(row, list.length - 1)]!;
  }
  return null;
}
