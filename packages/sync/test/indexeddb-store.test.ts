import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { IndexedDbStore } from '../src/index.ts';

let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
});
const open = () => IndexedDbStore.open('test', factory);

function textUpdates(count: number): { updates: Uint8Array[]; text: string } {
  const doc = new Y.Doc();
  const updates: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array) => updates.push(update));
  for (let i = 0; i < count; i++) doc.getText('t').insert(i, String(i % 10));
  return { updates, text: doc.getText('t').toString() };
}

async function readText(store: IndexedDbStore): Promise<string> {
  const doc = new Y.Doc();
  for (const update of (await store.load('a')).updates) Y.applyUpdate(doc, update);
  return doc.getText('t').toString();
}

describe('IndexedDbStore', () => {
  it('keeps updates and the unsynced marker across sessions', async () => {
    const { updates, text } = textUpdates(5);
    const first = await open();
    await first.append('a', updates, { unsynced: true });
    first.close();

    const second = await open();
    expect((await second.load('a')).unsynced).toBe(true);
    expect(await readText(second)).toBe(text);
    await second.markSynced('a');
    expect((await (await open()).load('a')).unsynced).toBe(false);
  });

  it('does not mark changes that came from the server', async () => {
    const store = await open();
    await store.append('a', textUpdates(1).updates, { unsynced: false });
    expect((await store.load('a')).unsynced).toBe(false);
  });

  it("does not clear another tab's marker that it has not seen", async () => {
    const [tab1, tab2] = [await open(), await open()];
    await tab1.load('a');
    await tab2.append('a', textUpdates(1).updates, { unsynced: true });
    await tab1.markSynced('a');
    expect((await tab1.load('a')).unsynced).toBe(true);
  });

  it('compacts without losing concurrent appends from another tab', async () => {
    const { updates, text } = textUpdates(250);
    const [tab1, tab2] = [await open(), await open()];
    await Promise.all(
      updates.map((update, i) => (i % 2 ? tab1 : tab2).append('a', [update], { unsynced: true })),
    );
    expect((await tab1.load('a')).updates.length).toBeLessThan(100);
    expect(await readText(tab1)).toBe(text);
  });

  it('removes a document from the device', async () => {
    const store = await open();
    await store.append('a', textUpdates(3).updates, { unsynced: true });
    await store.append('b', textUpdates(1).updates, { unsynced: true });
    await store.remove('a');
    expect(await store.load('a')).toEqual({ updates: [], unsynced: false });
    expect((await store.load('b')).updates).toHaveLength(1);
  });
});
