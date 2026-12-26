import * as Y from 'yjs';
import { isTaskStatus, type DocumentMeta, type Task, type TaskStatus } from './types.ts';

/**
 * Bumped whenever a change to the collaborative schema (this file, or the
 * editor's node types) would make an older client drop content it cannot
 * represent. The server refuses clients on a different version.
 */
export const SCHEMA_VERSION = 1;

/** Transaction origin of every command, which is what scopes undo to local changes. */
export const LOCAL_ORIGIN = Symbol('syncboard.local');

export const MAX_TITLE_LENGTH = 500;

type Entry = Y.Map<unknown>;

export interface CommandContext {
  now(): number;
  newId(): string;
}

const defaultContext: CommandContext = {
  now: () => Date.now(),
  newId: () => crypto.randomUUID(),
};

/**
 * The tasks and the document list of one workspace.
 *
 * Every task is a single Y.Map under a stable id, and every property is its own
 * key. Concurrent edits to different properties therefore merge, and a task can
 * never appear in two columns. Deletion sets `deletedAt` instead of removing the
 * entry: removing it would discard edits made concurrently by somebody else.
 */
export class WorkspaceModel {
  readonly doc: Y.Doc;
  private readonly tasks: Y.Map<Entry>;
  private readonly documents: Y.Map<Entry>;
  private readonly context: CommandContext;

  constructor(doc: Y.Doc, context: CommandContext = defaultContext) {
    this.doc = doc;
    this.tasks = doc.getMap<Entry>('tasks');
    this.documents = doc.getMap<Entry>('documents');
    this.context = context;
  }

  // --- tasks ---------------------------------------------------------------

  createTask(input: { title: string; createdBy: string; status?: TaskStatus }): string {
    const id = this.context.newId();
    this.transact(() => {
      const entry: Entry = new Y.Map();
      entry.set('title', cleanTitle(input.title));
      entry.set('status', input.status ?? 'todo');
      entry.set('createdBy', input.createdBy);
      entry.set('createdAt', this.context.now());
      entry.set('deletedAt', null);
      entry.set('description', new Y.XmlFragment());
      this.tasks.set(id, entry);
    });
    return id;
  }

  renameTask(id: string, title: string): void {
    this.setField(this.tasks, id, 'title', cleanTitle(title));
  }

  moveTask(id: string, status: TaskStatus): void {
    this.setField(this.tasks, id, 'status', status);
  }

  deleteTask(id: string): void {
    this.setField(this.tasks, id, 'deletedAt', this.context.now());
  }

  restoreTask(id: string): void {
    this.setField(this.tasks, id, 'deletedAt', null);
  }

  getTask(id: string): Task | null {
    const entry = this.tasks.get(id);
    return entry instanceof Y.Map ? readTask(id, entry) : null;
  }

  /** Collaborative rich text, so concurrent edits to a description merge. */
  getTaskDescription(id: string): Y.XmlFragment | null {
    const entry = this.tasks.get(id);
    if (!(entry instanceof Y.Map)) return null;
    const description = entry.get('description');
    return description instanceof Y.XmlFragment ? description : null;
  }

  listTasks(options: { deleted?: boolean } = {}): Task[] {
    return list(this.tasks, readTask, options.deleted ?? false);
  }

  // --- documents -----------------------------------------------------------

  createDocument(title: string): string {
    const id = this.context.newId();
    this.transact(() => {
      const entry: Entry = new Y.Map();
      entry.set('title', cleanTitle(title));
      entry.set('createdAt', this.context.now());
      entry.set('deletedAt', null);
      this.documents.set(id, entry);
    });
    return id;
  }

  renameDocument(id: string, title: string): void {
    this.setField(this.documents, id, 'title', cleanTitle(title));
  }

  deleteDocument(id: string): void {
    this.setField(this.documents, id, 'deletedAt', this.context.now());
  }

  restoreDocument(id: string): void {
    this.setField(this.documents, id, 'deletedAt', null);
  }

  getDocument(id: string): DocumentMeta | null {
    const entry = this.documents.get(id);
    return entry instanceof Y.Map ? readDocument(id, entry) : null;
  }

  listDocuments(options: { deleted?: boolean } = {}): DocumentMeta[] {
    return list(this.documents, readDocument, options.deleted ?? false);
  }

  // --- observation ---------------------------------------------------------

  observeTasks(listener: () => void): () => void {
    this.tasks.observeDeep(listener);
    return () => this.tasks.unobserveDeep(listener);
  }

  observeDocuments(listener: () => void): () => void {
    this.documents.observeDeep(listener);
    return () => this.documents.unobserveDeep(listener);
  }

  /** Undo for board commands. It only ever reverts changes made through this client. */
  createUndoManager(): Y.UndoManager {
    return new Y.UndoManager([this.tasks, this.documents], {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      captureTimeout: 0,
    });
  }

  private setField(map: Y.Map<Entry>, id: string, key: string, value: unknown): void {
    const entry = map.get(id);
    // Skipping no-op writes matters: each write is a new operation that could
    // win over a concurrent, meaningful one.
    if (!(entry instanceof Y.Map) || entry.get(key) === value) return;
    this.transact(() => entry.set(key, value));
  }

  private transact(fn: () => void): void {
    this.doc.transact(fn, LOCAL_ORIGIN);
  }
}

function cleanTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH);
}

// Content arrives from other clients, so reads never assume it is well formed.

function readTask(id: string, entry: Entry): Task {
  const status = entry.get('status');
  return {
    id,
    title: asString(entry.get('title')),
    status: isTaskStatus(status) ? status : 'todo',
    createdBy: asString(entry.get('createdBy')),
    createdAt: asNumber(entry.get('createdAt')) ?? 0,
    deletedAt: asNumber(entry.get('deletedAt')),
  };
}

function readDocument(id: string, entry: Entry): DocumentMeta {
  return {
    id,
    title: asString(entry.get('title')),
    createdAt: asNumber(entry.get('createdAt')) ?? 0,
    deletedAt: asNumber(entry.get('deletedAt')),
  };
}

function list<T extends { id: string; createdAt: number; deletedAt: number | null }>(
  map: Y.Map<Entry>,
  read: (id: string, entry: Entry) => T,
  deleted: boolean,
): T[] {
  const items: T[] = [];
  map.forEach((entry, id) => {
    if (!(entry instanceof Y.Map)) return;
    const item = read(id, entry);
    if ((item.deletedAt !== null) === deleted) items.push(item);
  });
  // Creation time comes from client clocks; the id makes the order total, so
  // every replica renders the same list.
  return items.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

const asString = (value: unknown): string => (typeof value === 'string' ? value : '');
const asNumber = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
