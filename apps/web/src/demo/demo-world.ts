import {
  SCHEMA_VERSION,
  WorkspaceModel,
  documentDocName,
  workspaceDocName,
} from '@syncboard/domain';
import { MemoryDocStore, MemoryLocalStore, SyncServer, loopbackTransport } from '@syncboard/sync';
import * as Y from 'yjs';
import { CONTENT_FIELD } from '../editor/document-page.tsx';
import { Store } from '../lib/store.ts';
import { WorkspaceSession } from '../sync/workspace-session.ts';

const WORKSPACE_ID = '00000000-0000-4000-8000-00000000de30';
const PARAGRAPH = 'Sessions expire after 30 minutes.';

/**
 * Two devices and a server in one browser tab. All three run the same code as
 * the real thing; only the network, the disk and the browsers are stand-ins.
 */
export class DemoWorld {
  readonly alice: WorkspaceSession;
  readonly bob: WorkspaceSession;
  readonly serverUp = new Store(true);
  /** Both devices have received the initial content. */
  readonly ready = new Store(false);
  readonly disk = new MemoryDocStore(40);
  readonly taskId: string;
  readonly documentId: string;
  private server: SyncServer | null = null;

  constructor() {
    const { taskId, documentId } = this.seed();
    this.taskId = taskId;
    this.documentId = documentId;
    this.startServer();
    this.alice = this.device('alice', 'Alice');
    this.bob = this.device('bob', 'Bob');
    const devices = [this.alice, this.bob];
    for (const { client } of devices) {
      client.subscribe(() => {
        if (this.ready.get()) return;
        const documents = devices.every((device) => device.documents.get().length > 0);
        const synced = devices.every((device) => device.client.getSnapshot().status === 'synced');
        this.ready.set(documents && synced);
      });
    }
  }

  /** Kills the server: writes in progress are lost, and nobody is told. */
  crashServer(): void {
    const server = this.server;
    this.server = null;
    this.serverUp.set(false);
    this.disk.crash();
    void server?.shutdown();
  }

  startServer(): void {
    this.server = new SyncServer({
      store: this.disk,
      schemaVersion: SCHEMA_VERSION,
      authorize: async () => 'ok',
    });
    this.serverUp.set(true);
  }

  /** Types into the shared paragraph, as the editor would. */
  write(session: WorkspaceSession, find: string, insert: string): void {
    const { doc } = session.documentReplica(this.documentId);
    for (const node of doc.getXmlFragment(CONTENT_FIELD).createTreeWalker(() => true)) {
      if (!(node instanceof Y.XmlText)) continue;
      const at = String(node).indexOf(find);
      if (at < 0) continue;
      node.insert(at + find.length, insert);
      return;
    }
  }

  destroy(): void {
    this.alice.destroy();
    this.bob.destroy();
    this.crashServer();
  }

  private device(id: string, name: string): WorkspaceSession {
    const user = { id, name, avatarUrl: null };
    return new WorkspaceSession({
      workspaceId: WORKSPACE_ID,
      user,
      store: new MemoryLocalStore(),
      connect: loopbackTransport(
        () => this.server,
        { userId: id, identity: { ...user } },
        { latencyMs: 60 },
      ),
    });
  }

  private seed(): { taskId: string; documentId: string } {
    // Distinct times, because tasks created in the same millisecond have no fixed order.
    let now = Date.now() - 60_000;
    const model = new WorkspaceModel(new Y.Doc(), {
      now: () => now++,
      newId: () => crypto.randomUUID(),
    });
    const create = (title: string, status: 'todo' | 'in_progress' | 'done') =>
      model.createTask({ title, status, createdBy: 'alice' });
    create('Rotate the signing keys', 'done');
    create('Write the session spec', 'in_progress');
    create('Add a rate limit', 'todo');
    const taskId = create('Fix login bug', 'todo');
    const documentId = model.createDocument('Session spec');

    const content = new Y.Doc();
    const paragraph = new Y.XmlElement('paragraph');
    paragraph.insert(0, [new Y.XmlText(PARAGRAPH)]);
    content.getXmlFragment(CONTENT_FIELD).insert(0, [paragraph]);
    this.disk.seed(workspaceDocName(WORKSPACE_ID), Y.encodeStateAsUpdate(model.doc));
    this.disk.seed(documentDocName(WORKSPACE_ID, documentId), Y.encodeStateAsUpdate(content));
    return { taskId, documentId };
  }
}
