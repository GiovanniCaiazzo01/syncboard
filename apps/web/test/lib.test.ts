import { describe, expect, it, vi } from 'vitest';
import { parseRoute } from '../src/lib/router.ts';
import { createListStore } from '../src/lib/store.ts';

describe('parseRoute', () => {
  it.each([
    ['/', { page: 'home' }],
    ['/demo', { page: 'demo' }],
    ['/invite/abc', { page: 'invite', token: 'abc' }],
    ['/w/1', { page: 'board', workspaceId: '1', taskId: null }],
    ['/w/1/t/2', { page: 'board', workspaceId: '1', taskId: '2' }],
    ['/w/1/d/2', { page: 'document', workspaceId: '1', documentId: '2' }],
    ['/w/1/x/2', { page: 'not-found' }],
    ['/w/1/d/2/3', { page: 'not-found' }],
    ['/nope', { page: 'not-found' }],
  ])('%s', (path, route) => expect(parseRoute(path)).toEqual(route));
});

describe('createListStore', () => {
  it('keeps the identity of items that did not change', () => {
    let items = [
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B' },
    ];
    let change = () => {};
    const store = createListStore(
      (listener) => {
        change = listener;
        return () => {};
      },
      () => items.map((item) => ({ ...item })),
    );
    const before = store.get();
    const listener = vi.fn();
    store.subscribe(listener);
    items = [items[0]!, { id: 'b', title: 'Changed' }];
    change();
    expect(listener).toHaveBeenCalledOnce();
    expect(store.get()[0]).toBe(before[0]);
    expect(store.get()[1]).toEqual({ id: 'b', title: 'Changed' });
  });
});
