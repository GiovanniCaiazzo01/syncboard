import { useSyncExternalStore } from 'react';

export type Route =
  | { page: 'home' }
  | { page: 'demo' }
  | { page: 'invite'; token: string }
  | { page: 'board'; workspaceId: string; taskId: string | null }
  | { page: 'document'; workspaceId: string; documentId: string }
  | { page: 'not-found' };

export const paths = {
  board: (workspaceId: string, taskId?: string) =>
    `/w/${workspaceId}${taskId ? `/t/${taskId}` : ''}`,
  document: (workspaceId: string, documentId: string) => `/w/${workspaceId}/d/${documentId}`,
};

export function parseRoute(path: string): Route {
  const [first, second, third, fourth, ...rest] = path.split('/').filter(Boolean);
  if (rest.length > 0) return { page: 'not-found' };
  if (!first) return { page: 'home' };
  if (first === 'demo' && !second) return { page: 'demo' };
  if (first === 'invite' && second && !third) return { page: 'invite', token: second };
  if (first === 'w' && second) {
    if (!third) return { page: 'board', workspaceId: second, taskId: null };
    if (third === 't' && fourth) return { page: 'board', workspaceId: second, taskId: fourth };
    if (third === 'd' && fourth)
      return { page: 'document', workspaceId: second, documentId: fourth };
  }
  return { page: 'not-found' };
}

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (path === location.pathname + location.search) return;
  history[options.replace ? 'replaceState' : 'pushState'](null, '', path);
  notify();
}

export function usePath(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      window.addEventListener('popstate', listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener('popstate', listener);
      };
    },
    () => location.pathname,
  );
}
