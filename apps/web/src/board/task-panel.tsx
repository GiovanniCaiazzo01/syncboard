import { TASK_STATUSES, type Task } from '@syncboard/domain';
import { Trash2, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Editor } from '../editor/editor.tsx';
import { useWorkspace } from '../sync/hooks.ts';
import { IconButton, cx } from '../ui/controls.tsx';
import { TitleField } from '../ui/title-field.tsx';
import { deleteTask } from './board.tsx';
import { STATUS_NAME, StatusIcon } from './status-icon.tsx';

const created = new Intl.DateTimeFormat('en', { dateStyle: 'medium' });

/** Opens beside the board, so the board stays usable. */
export function TaskPanel({ task, onClose }: { task: Task; onClose: () => void }) {
  const { model, replica } = useWorkspace();
  const description = model.getTaskDescription(task.id);
  const title = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const opener = document.activeElement;
    title.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <aside
      aria-label="Task"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) onClose();
      }}
      className="flex w-full animate-panel flex-col overflow-y-auto border-line bg-canvas max-lg:absolute max-lg:inset-0 max-lg:z-20 lg:w-md lg:shrink-0 lg:border-l"
    >
      <div className="flex items-center gap-1 px-3 pt-2">
        <div role="radiogroup" aria-label="Status" className="mr-auto flex gap-1">
          {TASK_STATUSES.map((status) => (
            <label
              key={status}
              className={cx(
                'flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 has-focus-visible:outline-2 has-focus-visible:outline-focus pointer-coarse:h-9',
                status === task.status ? 'bg-hover font-medium' : 'text-soft hover:bg-hover',
              )}
            >
              <input
                type="radio"
                name="status"
                className="sr-only"
                checked={status === task.status}
                onChange={() => model.moveTask(task.id, status)}
              />
              <StatusIcon status={status} />
              {STATUS_NAME[status]}
            </label>
          ))}
        </div>
        <IconButton
          label="Delete task"
          onClick={() => {
            deleteTask(model, task.id);
            onClose();
          }}
        >
          <Trash2 size={15} />
        </IconButton>
        <IconButton label="Close" shortcut="Esc" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>
      <div className="flex flex-1 flex-col px-5 pt-4 pb-10">
        <TitleField
          ref={title}
          value={task.title}
          onCommit={(value) => model.renameTask(task.id, value)}
          aria-label="Task title"
          placeholder="Untitled task"
          maxLength={500}
          className="w-full rounded-sm bg-transparent text-xl font-semibold tracking-tight outline-none"
        />
        <p className="mt-1 mb-5 text-soft">Created {created.format(task.createdAt)}</p>
        {description && (
          <Editor
            fragment={description}
            awareness={replica.awareness}
            label="Task description"
            placeholder="Add a description"
          />
        )}
      </div>
    </aside>
  );
}
