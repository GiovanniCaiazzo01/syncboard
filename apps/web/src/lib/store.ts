import { useSyncExternalStore } from 'react';

/** A value React components can read, and anything can set. */
export class Store<T> {
  private value: T;
  private readonly listeners = new Set<() => void>();

  constructor(value: T) {
    this.value = value;
  }

  get = (): T => this.value;

  set = (value: T): void => {
    if (Object.is(value, this.value)) return;
    this.value = value;
    this.listeners.forEach((listener) => listener());
  };

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

export const useStore = <T>(store: Pick<Store<T>, 'get' | 'subscribe'>): T =>
  useSyncExternalStore(store.subscribe, store.get);

/**
 * Turns "something changed, read it all again" into a list where unchanged items
 * keep their identity, so that memoized rows do not render again.
 */
export function createListStore<T extends { id: string }>(
  observe: (listener: () => void) => () => void,
  read: () => T[],
): Pick<Store<T[]>, 'get' | 'subscribe'> {
  let current = read();
  const refresh = () => {
    const previous = new Map(current.map((item) => [item.id, item]));
    current = read().map((item) => {
      const old = previous.get(item.id);
      return old && shallowEqual(old, item) ? old : item;
    });
  };
  // One observer for the store's lifetime: snapshots stay right between renders.
  const listeners = new Set<() => void>();
  observe(() => {
    refresh();
    listeners.forEach((listener) => listener());
  });
  return {
    get: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

function shallowEqual<T extends object>(a: T, b: T): boolean {
  const keys = Object.keys(b) as (keyof T)[];
  return Object.keys(a).length === keys.length && keys.every((key) => Object.is(a[key], b[key]));
}
