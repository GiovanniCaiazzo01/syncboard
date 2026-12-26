export const TASK_STATUSES = ['todo', 'in_progress', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface Task {
  id: string;
  title: string;
  status: TaskStatus;
  /** Informational: any member can write any workspace content, so this is not proof of authorship. */
  createdBy: string;
  createdAt: number;
  deletedAt: number | null;
}

export interface DocumentMeta {
  id: string;
  title: string;
  createdAt: number;
  deletedAt: number | null;
}

export function isTaskStatus(value: unknown): value is TaskStatus {
  return (TASK_STATUSES as readonly unknown[]).includes(value);
}
