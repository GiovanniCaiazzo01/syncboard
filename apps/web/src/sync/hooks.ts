import type { Replica, SyncSnapshot } from '@syncboard/sync';
import { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import { useStore } from '../lib/store.ts';
import type { Identity, WorkspaceSession } from './workspace-session.ts';

export const WorkspaceContext = createContext<WorkspaceSession | null>(null);

export function useWorkspace(): WorkspaceSession {
  const session = useContext(WorkspaceContext);
  if (!session) throw new Error('useWorkspace needs a WorkspaceContext');
  return session;
}

export const useTasks = () => useStore(useWorkspace().tasks);
export const useDocuments = () => useStore(useWorkspace().documents);

/** Renders on every sync event. Use `useSyncValue` for one part of it. */
export function useSyncSnapshot(): SyncSnapshot {
  const { client } = useWorkspace();
  const [subscribe, get] = useMemo(
    () => [(fn: () => void) => client.subscribe(fn), () => client.getSnapshot()],
    [client],
  );
  return useSyncExternalStore(subscribe, get);
}

/** `select` has to return a primitive. */
export function useSyncValue<T extends string | number | boolean | null>(
  select: (snapshot: SyncSnapshot) => T,
): T {
  const { client } = useWorkspace();
  return useSyncExternalStore(
    (fn) => client.subscribe(fn),
    () => select(client.getSnapshot()),
  );
}

export interface Collaborator extends Identity {
  key: number;
}

/** Everybody else in the workspace, once per person however many tabs they have. */
export function useCollaborators(): Collaborator[] {
  const { replica, user } = useWorkspace();
  return useStore(useMemo(() => collaboratorStore(replica, user.id), [replica, user.id]));
}

function collaboratorStore({ awareness }: Replica, ownId: string) {
  let cached: Collaborator[] = [];
  let cachedKey = '';
  return {
    subscribe(listener: () => void) {
      awareness.on('change', listener);
      return () => awareness.off('change', listener);
    },
    get() {
      const people = new Map<string, Collaborator>();
      for (const [clientId, state] of awareness.getStates()) {
        const person = (state as { user?: Partial<Identity> }).user;
        if (clientId === awareness.clientID || !person?.id || person.id === ownId) continue;
        people.set(person.id, {
          key: clientId,
          id: person.id,
          name: person.name ?? 'Someone',
          avatarUrl: person.avatarUrl ?? null,
        });
      }
      const next = [...people.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
      const key = JSON.stringify(next);
      if (key !== cachedKey) {
        cached = next;
        cachedKey = key;
      }
      return cached;
    },
  };
}
