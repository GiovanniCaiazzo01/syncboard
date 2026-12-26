import type { MeResponse } from '@syncboard/server/api-types';
import { NetworkError, api } from '../lib/api.ts';
import { Store } from '../lib/store.ts';

export type SessionState =
  | { status: 'loading' }
  | { status: 'ready'; me: MeResponse; fromCache: boolean }
  /** First visit, and the server cannot be reached. */
  | { status: 'unreachable' };

const CACHE_KEY = 'syncboard:me';
export const session = new Store<SessionState>({ status: 'loading' });

/** Falls back to the last known answer, so the app opens without a network. */
export async function refreshSession(): Promise<void> {
  try {
    const me = await api<MeResponse>('GET', '/api/me');
    localStorage.setItem(CACHE_KEY, JSON.stringify(me));
    session.set({ status: 'ready', me, fromCache: false });
  } catch (error) {
    if (!(error instanceof NetworkError)) console.error(error);
    if (session.get().status === 'ready') return;
    const me = readCache();
    session.set(me ? { status: 'ready', me, fromCache: true } : { status: 'unreachable' });
  }
}

export const databaseName = (userId: string) => `syncboard-${userId}`;

/** Signs out and erases this user's content from the device. */
export async function signOut(userId: string): Promise<void> {
  await api('POST', '/api/auth/logout');
  localStorage.removeItem(CACHE_KEY);
  indexedDB.deleteDatabase(databaseName(userId));
  await refreshSession();
}

function readCache(): MeResponse | null {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null') as MeResponse | null;
  } catch {
    return null;
  }
}
