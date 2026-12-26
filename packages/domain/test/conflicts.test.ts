import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { WorkspaceModel, documentDocName, parseDocName, workspaceDocName } from '../src/index.ts';

let clock = 0;
const context = { now: () => ++clock, newId: () => crypto.randomUUID() };

function replica(from?: WorkspaceModel): WorkspaceModel {
  const doc = new Y.Doc();
  if (from) Y.applyUpdate(doc, Y.encodeStateAsUpdate(from.doc));
  return new WorkspaceModel(doc, context);
}

function sync(...models: WorkspaceModel[]): void {
  const updates = models.map((m) => Y.encodeStateAsUpdate(m.doc));
  for (const model of models) for (const update of updates) Y.applyUpdate(model.doc, update);
}

function pair() {
  const alice = replica();
  const id = alice.createTask({ title: 'Write docs', createdBy: 'alice' });
  return { alice, bob: replica(alice), id };
}

describe('conflict policies', () => {
  it('keeps both a concurrent rename and a concurrent move', () => {
    const { alice, bob, id } = pair();
    alice.moveTask(id, 'done');
    bob.renameTask(id, 'Write better docs');
    sync(alice, bob);
    for (const model of [alice, bob]) {
      expect(model.listTasks()).toMatchObject([{ id, title: 'Write better docs', status: 'done' }]);
    }
  });

  it('resolves concurrent moves to one location, the same on every replica', () => {
    const { alice, bob, id } = pair();
    alice.moveTask(id, 'done');
    bob.moveTask(id, 'in_progress');
    sync(alice, bob);
    // The documented rule: the higher Yjs client id wins, not the later wall clock.
    const winner = alice.doc.clientID > bob.doc.clientID ? 'done' : 'in_progress';
    expect(alice.getTask(id)?.status).toBe(winner);
    expect(bob.getTask(id)?.status).toBe(winner);
    expect(alice.listTasks()).toHaveLength(1);
  });

  it('keeps a task deleted when it was edited concurrently, and restores it with the edits', () => {
    const { alice, bob, id } = pair();
    alice.deleteTask(id);
    bob.renameTask(id, 'Edited while deleted');
    bob.getTaskDescription(id)?.insert(0, [new Y.XmlText('kept')]);
    sync(alice, bob);
    expect(alice.listTasks()).toEqual([]);
    expect(bob.listTasks()).toEqual([]);
    expect(bob.listTasks({ deleted: true })).toHaveLength(1);
    alice.restoreTask(id);
    sync(alice, bob);
    expect(bob.listTasks()).toMatchObject([{ title: 'Edited while deleted' }]);
    expect(bob.getTaskDescription(id)?.toString()).toBe('kept');
  });

  it('merges concurrent description edits', () => {
    const { alice, bob, id } = pair();
    alice.getTaskDescription(id)?.insert(0, [new Y.XmlText('from alice')]);
    bob.getTaskDescription(id)?.insert(0, [new Y.XmlText('from bob')]);
    sync(alice, bob);
    const text = alice.getTaskDescription(id)?.toString();
    expect(text).toContain('from alice');
    expect(text).toContain('from bob');
    expect(bob.getTaskDescription(id)?.toString()).toBe(text);
  });

  it('keeps concurrently created tasks, in the same order everywhere', () => {
    const { alice, bob } = pair();
    alice.createTask({ title: 'A', createdBy: 'alice' });
    bob.createTask({ title: 'B', createdBy: 'bob' });
    sync(alice, bob);
    expect(alice.listTasks()).toHaveLength(3);
    expect(bob.listTasks()).toEqual(alice.listTasks());
  });
});

describe('undo', () => {
  it('reverts only local changes', () => {
    const { alice, bob, id } = pair();
    const undo = alice.createUndoManager();
    alice.moveTask(id, 'done');
    bob.renameTask(id, 'Renamed by Bob');
    sync(alice, bob);
    undo.undo();
    expect(alice.getTask(id)).toMatchObject({ status: 'todo', title: 'Renamed by Bob' });
    undo.redo();
    expect(alice.getTask(id)?.status).toBe('done');
  });

  it('brings back a deleted task', () => {
    const { alice, id } = pair();
    const undo = alice.createUndoManager();
    alice.deleteTask(id);
    undo.undo();
    expect(alice.listTasks()).toHaveLength(1);
  });
});

describe('reading untrusted content', () => {
  it('normalizes malformed entries instead of throwing', () => {
    const model = replica();
    const tasks = model.doc.getMap('tasks');
    tasks.set('not-a-map', 'oops');
    tasks.set(
      'bad',
      new Y.Map<unknown>([
        ['status', 'exploded'],
        ['title', 42],
      ]),
    );
    expect(model.listTasks()).toEqual([
      { id: 'bad', title: '', status: 'todo', createdBy: '', createdAt: 0, deletedAt: null },
    ]);
  });

  it('writes nothing for a no-op edit', () => {
    const { alice, id } = pair();
    const before = Y.encodeStateVector(alice.doc);
    alice.moveTask(id, 'todo');
    alice.renameTask(id, '  Write   docs ');
    expect(Y.encodeStateVector(alice.doc)).toEqual(before);
  });
});

describe('document names', () => {
  it('round-trips and rejects anything else', () => {
    const a = crypto.randomUUID();
    const b = crypto.randomUUID();
    expect(parseDocName(workspaceDocName(a))).toEqual({ kind: 'workspace', workspaceId: a });
    expect(parseDocName(documentDocName(a, b))).toEqual({
      kind: 'document',
      workspaceId: a,
      documentId: b,
    });
    for (const bad of ['', 'ws:', `ws:${a}x`, `doc:${a}`, `ws:${a}:${b}`, `doc:${a}:${b}\n`]) {
      expect(parseDocName(bad)).toBeNull();
    }
  });
});
