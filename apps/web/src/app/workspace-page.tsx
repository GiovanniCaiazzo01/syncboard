import type { MeResponse, SessionUser, WorkspaceSummary } from '@syncboard/server/api-types';
import {
  Activity,
  FilePlus2,
  FileText,
  Menu,
  Plus,
  SquareCheck,
  SquareKanban,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Board } from '../board/board.tsx';
import { TaskPanel } from '../board/task-panel.tsx';
import { DocumentPage } from '../editor/document-page.tsx';
import { messageOf } from '../lib/api.ts';
import { downloadLocalCopy } from '../lib/export.ts';
import { navigate, paths, type Route } from '../lib/router.ts';
import {
  WorkspaceContext,
  useCollaborators,
  useDocuments,
  useSyncValue,
  useTasks,
  useWorkspace,
} from '../sync/hooks.ts';
import { Inspector } from '../sync/inspector.tsx';
import { describeStatus } from '../sync/status-copy.ts';
import { SyncAnnouncer, SyncStatusLabel } from '../sync/sync-status.tsx';
import { WorkspaceSession } from '../sync/workspace-session.ts';
import { Avatar } from '../ui/avatar.tsx';
import { Button, Hint, IconButton } from '../ui/controls.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { Link } from '../ui/link.tsx';
import { showToast } from '../ui/toasts.tsx';
import { CommandMenu, type Command } from './command-menu.tsx';
import { MembersDialog } from './members-dialog.tsx';
import { reloadForUpdate } from './service-worker.ts';
import { signOut } from './session.ts';
import { Sidebar } from './sidebar.tsx';

type WorkspaceRoute = Extract<Route, { workspaceId: string }>;

export function WorkspacePage(props: {
  route: WorkspaceRoute;
  workspace: WorkspaceSummary;
  user: SessionUser;
  me: MeResponse;
}) {
  const { workspace, user } = props;
  const [session, setSession] = useState<WorkspaceSession | null>(null);
  const { id: userId, name, avatarUrl } = user;

  useEffect(() => {
    let cancelled = false;
    let opened: WorkspaceSession | null = null;
    void WorkspaceSession.open(workspace.id, { id: userId, name, avatarUrl }).then((result) => {
      if (cancelled) return result.destroy();
      opened = result;
      setSession(result);
    });
    return () => {
      cancelled = true;
      setSession(null);
      opened?.destroy();
    };
  }, [workspace.id, userId, name, avatarUrl]);

  useEffect(() => {
    if (!session) return;
    const retry = () => {
      if (document.visibilityState === 'visible') session.client.retryNow();
    };
    const warn = (event: BeforeUnloadEvent) => {
      if (session.client.getSnapshot().unsaved) event.preventDefault();
    };
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
      window.removeEventListener('beforeunload', warn);
    };
  }, [session]);

  if (!session) return null;
  return (
    <WorkspaceContext value={session}>
      <Shell {...props} />
    </WorkspaceContext>
  );
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches('input, textarea, select'));

function Shell({ route, workspace, user, me }: Parameters<typeof WorkspacePage>[0]) {
  const session = useWorkspace();
  const tasks = useTasks();
  const documents = useDocuments();
  const status = useSyncValue((snapshot) => snapshot.status);
  const error = useSyncValue((snapshot) => snapshot.error);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const boardPath = paths.board(workspace.id);

  const openTaskById = useCallback(
    (id: string) => navigate(paths.board(workspace.id, id)),
    [workspace.id],
  );

  const newDocument = useCallback(() => {
    navigate(paths.document(workspace.id, session.model.createDocument('')));
  }, [session, workspace.id]);

  const newTask = useCallback(() => {
    navigate(boardPath);
    // The board may have to render first.
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>('[data-new-task="todo"]')?.focus(),
    );
  }, [boardPath]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setMenuOpen((open) => !open);
        return;
      }
      // Dialogs and text fields keep their own keys, including undo.
      if (event.defaultPrevented || isTyping(event.target)) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const key = event.key.toLowerCase();
      if (command && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) session.undo.redo();
        else session.undo.undo();
        return;
      }
      if (command || event.altKey) return;
      const action = { c: newTask, d: newDocument, i: () => setInspecting((on) => !on) }[key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [session, newTask, newDocument]);

  const commands = (): Command[] => {
    const offline = session.simulatedOffline.get();
    return [
      { id: 'new-task', label: 'New task', icon: Plus, shortcut: 'C', run: newTask },
      {
        id: 'new-document',
        label: 'New document',
        icon: FilePlus2,
        shortcut: 'D',
        run: newDocument,
      },
      { id: 'board', label: 'Go to board', icon: SquareKanban, run: () => navigate(boardPath) },
      {
        id: 'inspector',
        label: inspecting ? 'Close Sync Inspector' : 'Open Sync Inspector',
        icon: Activity,
        shortcut: 'I',
        run: () => setInspecting(!inspecting),
      },
      {
        id: 'network',
        label: offline ? 'Go back online' : 'Work offline',
        icon: offline ? Wifi : WifiOff,
        run: () => session.setOffline(!offline),
      },
      { id: 'members', label: 'Members and invites', icon: Users, run: () => setMembersOpen(true) },
      ...documents.map((meta) => ({
        id: meta.id,
        label: meta.title || 'Untitled',
        icon: FileText,
        run: () => navigate(paths.document(workspace.id, meta.id)),
      })),
      ...tasks.map((task) => ({
        id: task.id,
        label: task.title || 'Untitled task',
        icon: SquareCheck,
        searchOnly: true,
        run: () => navigate(paths.board(workspace.id, task.id)),
      })),
    ];
  };

  const openTask = route.page === 'board' ? tasks.find((task) => task.id === route.taskId) : null;
  const openDocument =
    route.page === 'document' ? documents.find((meta) => meta.id === route.documentId) : null;
  const pageTitle = openDocument ? openDocument.title || 'Untitled' : 'Board';

  useEffect(() => {
    document.title = `${pageTitle} · ${workspace.name}`;
  }, [pageTitle, workspace.name]);

  const confirmSignOut = async () => {
    try {
      await signOut(user.id);
      navigate('/');
    } catch (reason) {
      showToast({ text: messageOf(reason) });
    }
  };

  return (
    <div className="flex h-full">
      <Sidebar
        route={route}
        workspace={workspace}
        workspaces={me.workspaces}
        user={user}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onSearch={() => setMenuOpen(true)}
        onMembers={() => setMembersOpen(true)}
        onNewDocument={newDocument}
        onSignOut={() => {
          if (session.client.getSnapshot().unsynced) setSigningOut(true);
          else void confirmSignOut();
        }}
      />
      <div className="relative flex min-w-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-3">
            <IconButton
              label="Open menu"
              className="md:hidden"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu size={17} />
            </IconButton>
            <h1 className="min-w-0 flex-1 truncate pl-1 font-semibold">{pageTitle}</h1>
            <Presence />
            <Hint text="Sync Inspector" shortcut="I">
              <button
                type="button"
                aria-pressed={inspecting}
                onClick={() => setInspecting(!inspecting)}
                className="h-8 rounded-md px-2 transition-colors duration-150 hover:bg-hover aria-pressed:bg-hover"
              >
                <SyncStatusLabel status={status} />
              </button>
            </Hint>
          </header>
          <SyncAnnouncer status={status} />
          <Notice error={error} />
          <main className="relative flex min-h-0 flex-1">
            <div className="min-w-0 flex-1">
              {error === 'forbidden' ? (
                <AccessLost />
              ) : route.page === 'board' ? (
                <Board selectedId={route.taskId} onOpen={openTaskById} />
              ) : openDocument ? (
                <DocumentPage key={openDocument.id} meta={openDocument} />
              ) : (
                <MissingDocument id={route.documentId} />
              )}
            </div>
            {openTask && error !== 'forbidden' && (
              <TaskPanel key={openTask.id} task={openTask} onClose={() => navigate(boardPath)} />
            )}
          </main>
        </div>
        {inspecting && <Inspector onClose={() => setInspecting(false)} />}
      </div>

      <CommandMenu open={menuOpen} onOpenChange={setMenuOpen} commands={commands} />
      <MembersDialog
        workspace={workspace}
        userId={user.id}
        open={membersOpen}
        onOpenChange={setMembersOpen}
      />
      <Dialog
        title="Some changes are not synced"
        description="Signing out erases your workspaces from this device. Changes that have not reached the server would be lost."
        open={signingOut}
        onOpenChange={setSigningOut}
      >
        <div className="flex gap-2">
          <Button tone="primary" onClick={() => setSigningOut(false)}>
            Stay signed in
          </Button>
          <Button tone="danger" onClick={() => void confirmSignOut()}>
            Sign out and lose them
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function Presence() {
  const people = useCollaborators();
  if (people.length === 0) return null;
  return (
    <ul aria-label="Also here" className="flex -space-x-1.5">
      {people.slice(0, 5).map((person) => (
        <li key={person.id} className="flex rounded-full ring-2 ring-canvas">
          <Avatar person={person} />
        </li>
      ))}
      {people.length > 5 && <li className="pl-3 text-soft">+{people.length - 5}</li>}
    </ul>
  );
}

function Notice({ error }: { error: string | null }) {
  const { client, replica } = useWorkspace();
  const connection = useSyncValue((snapshot) => snapshot.connection);
  const caughtUp = useSyncValue((snapshot) => snapshot.caughtUp);
  if (error && error !== 'forbidden') {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-danger-tint px-4 py-2"
      >
        <span>{describeStatus(client.getSnapshot())}</span>
        {error === 'version_mismatch' && (
          <button type="button" className="font-semibold underline" onClick={reloadForUpdate}>
            Reload
          </button>
        )}
        {error === 'unauthenticated' && (
          <Link href="/" className="font-semibold underline">
            Sign in
          </Link>
        )}
      </div>
    );
  }
  // Empty can mean "new" or "never downloaded". Offline, nobody can tell which.
  if (connection === 'offline' && !caughtUp && replica.doc.store.clients.size === 0) {
    return (
      <p role="status" className="bg-hover px-4 py-2">
        Nothing is stored on this device yet. If this workspace has content, it appears once you
        reconnect.
      </p>
    );
  }
  return null;
}

function AccessLost() {
  const session = useWorkspace();
  return (
    <div className="max-w-prose p-8">
      <h2 className="mb-2 text-xl font-semibold tracking-tight">
        You no longer have access to this workspace
      </h2>
      <p className="mb-5 text-soft">
        You were removed, or the workspace was deleted. This device still has a copy, including
        changes that were never synced.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          tone="primary"
          onClick={() =>
            downloadLocalCopy({
              workspaceId: session.workspaceId,
              model: session.model,
              documentReplica: (id) => session.documentReplica(id),
            })
          }
        >
          Download the copy
        </Button>
        <Button onClick={() => location.assign('/')}>Go to your workspaces</Button>
      </div>
    </div>
  );
}

function MissingDocument({ id }: { id: string }) {
  const { model, workspaceId } = useWorkspace();
  const caughtUp = useSyncValue((snapshot) => snapshot.caughtUp);
  const online = useSyncValue((snapshot) => snapshot.connection !== 'offline');
  const deleted = model.getDocument(id);
  if (!deleted && online && !caughtUp) return null;
  return (
    <div className="max-w-prose p-8">
      <h2 className="mb-2 text-xl font-semibold tracking-tight">
        {deleted ? `“${deleted.title || 'Untitled'}” was deleted` : 'There is no such document'}
      </h2>
      <p className="mb-5 text-soft">
        {deleted
          ? 'Its content is still there. Restore it to keep working on it.'
          : 'The link may be wrong, or the document has not reached this device yet.'}
      </p>
      {deleted ? (
        <Button tone="primary" onClick={() => model.restoreDocument(id)}>
          Restore document
        </Button>
      ) : (
        <Button onClick={() => navigate(paths.board(workspaceId))}>Go to the board</Button>
      )}
    </div>
  );
}
