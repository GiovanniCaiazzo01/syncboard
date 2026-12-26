import { X } from 'lucide-react';
import { Store, useStore } from '../lib/store.ts';
import { IconButton } from './controls.tsx';

interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
  sticky?: boolean;
}

const toasts = new Store<Toast[]>([]);
let nextId = 1;

const dismiss = (id: number) => toasts.set(toasts.get().filter((toast) => toast.id !== id));

export function showToast(toast: Omit<Toast, 'id'>): void {
  const id = nextId++;
  toasts.set([...toasts.get().slice(-2), { ...toast, id }]);
  if (!toast.sticky) setTimeout(() => dismiss(id), 7000);
}

export function Toasts() {
  const list = useStore(toasts);
  return (
    <div
      role="status"
      className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4"
    >
      {list.map((toast) => (
        <div
          key={toast.id}
          className="pointer-events-auto flex max-w-full animate-pop items-center gap-2 rounded-lg border border-line bg-raised py-1 pr-1 pl-3 shadow-pop"
        >
          <span className="truncate py-1">{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              className="rounded-md px-2 py-1 font-semibold hover:bg-hover"
              onClick={() => {
                toast.action?.run();
                dismiss(toast.id);
              }}
            >
              {toast.action.label}
            </button>
          )}
          <IconButton label="Dismiss" onClick={() => dismiss(toast.id)}>
            <X size={14} />
          </IconButton>
        </div>
      ))}
    </div>
  );
}
