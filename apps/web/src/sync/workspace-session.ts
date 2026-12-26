import type { SessionUser } from '@syncboard/server/api-types';
import {
  SCHEMA_VERSION,
  WorkspaceModel,
  documentDocName,
  workspaceDocName,
  type DocumentMeta,
  type Task,
} from '@syncboard/domain';
import {
  IndexedDbStore,
  MemoryLocalStore,
  SyncClient,
  broadcastPeerChannel,
  webSocketTransport,
  type Connect,
  type LocalStore,
  type PeerChannel,
  type Replica,
} from '@syncboard/sync';
import type { UndoManager } from 'yjs';
import { databaseName } from '../app/session.ts';
import { Store, createListStore } from '../lib/store.ts';

/** Enough for real workspaces, and below the server's subscription limit. */
const MAX_OFFLINE_DOCUMENTS = 500;

export type Identity = Pick<SessionUser, 'id' | 'name' | 'avatarUrl'>;

/** One open workspace: its connection, its content, and all of its documents. */
export class WorkspaceSession {
  readonly workspaceId: string;
  readonly user: Identity;
  readonly client: SyncClient;
  readonly replica: Replica;
  readonly model: WorkspaceModel;
  readonly undo: UndoManager;
  readonly tasks: Pick<Store<Task[]>, 'get' | 'subscribe'>;
  readonly documents: Pick<Store<DocumentMeta[]>, 'get' | 'subscribe'>;
  /** The network switch of the Sync Inspector. */
  readonly simulatedOffline = new Store(false);
  private readonly held = new Set<string>();
  private readonly closeStorage: () => void;

  constructor(options: {
    workspaceId: string;
    user: Identity;
    store: LocalStore;
    connect: Connect;
    channel?: PeerChannel;
  }) {
    this.workspaceId = options.workspaceId;
    this.user = options.user;
    this.client = new SyncClient({
      connect: options.connect,
      store: options.store,
      channel: options.channel ?? null,
      schemaVersion: SCHEMA_VERSION,
      onStorageError: (error) => console.error('Local storage failed', error),
    });
    this.closeStorage = () => {
      options.channel?.close();
      options.store.close();
    };
    this.replica = this.client.acquire(workspaceDocName(this.workspaceId));
    this.model = new WorkspaceModel(this.replica.doc);
    this.undo = this.model.createUndoManager();
    this.tasks = createListStore(
      (listener) => this.model.observeTasks(listener),
      () => this.model.listTasks(),
    );
    this.documents = createListStore(
      (listener) => this.model.observeDocuments(listener),
      () => this.model.listDocuments(),
    );
    // Every document is kept in sync, not only the open one. Otherwise one that
    // was never opened on this device would be missing offline.
    this.documents.subscribe(this.holdDocuments);
    this.holdDocuments();
    this.replica.awareness.setLocalState({ user: this.user });
    this.client.connect();
  }

  static async open(workspaceId: string, user: Identity): Promise<WorkspaceSession> {
    const name = databaseName(user.id);
    let store: LocalStore;
    try {
      store = await IndexedDbStore.open(name);
    } catch (error) {
      // Some private modes. The app works, and says that nothing is kept.
      console.error('IndexedDB is unavailable', error);
      store = new UnavailableStore();
    }
    const url = new URL('/sync', location.href);
    url.protocol = url.protocol.replace('http', 'ws');
    return new WorkspaceSession({
      workspaceId,
      user,
      store,
      connect: webSocketTransport(url.href),
      channel: broadcastPeerChannel(name),
    });
  }

  documentReplica(documentId: string): Replica {
    const name = documentDocName(this.workspaceId, documentId);
    const replica = this.client.acquire(name);
    // The session itself holds every document, so this extra claim can go.
    if (this.held.has(name)) this.client.release(name);
    else this.held.add(name);
    return replica;
  }

  setOffline(offline: boolean): void {
    this.simulatedOffline.set(offline);
    if (offline) this.client.disconnect();
    else this.client.connect();
  }

  /** Stops syncing now, and lets go once the last edits are written to this device. */
  destroy(): void {
    this.client.disconnect();
    const finish = () => {
      if (this.client.getSnapshot().unsaved) return;
      unsubscribe();
      this.undo.destroy();
      this.client.destroy();
      this.closeStorage();
    };
    const unsubscribe = this.client.subscribe(finish);
    finish();
  }

  private readonly holdDocuments = (): void => {
    for (const { id } of this.documents.get().slice(0, MAX_OFFLINE_DOCUMENTS)) {
      if (!this.held.has(documentDocName(this.workspaceId, id))) this.documentReplica(id);
    }
  };
}

/** Fails on purpose, which makes the status say that nothing is saved here. */
class UnavailableStore extends MemoryLocalStore {
  override load(): Promise<never> {
    return Promise.reject(new Error('IndexedDB is unavailable'));
  }
}
