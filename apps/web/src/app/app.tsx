import { Tooltip } from 'radix-ui';
import { Component, Suspense, lazy, useEffect, type ReactNode } from 'react';
import { parseRoute, usePath } from '../lib/router.ts';
import { useStore } from '../lib/store.ts';
import { Button } from '../ui/controls.tsx';
import { Link } from '../ui/link.tsx';
import { Toasts } from '../ui/toasts.tsx';
import { Demo, PageFrame, WelcomePage, WorkspacesPage } from './home-page.tsx';
import { InvitePage } from './invite-page.tsx';
import { refreshSession, session } from './session.ts';

// The editor is most of the code, and the first page does not need it.
const WorkspacePage = lazy(() =>
  import('./workspace-page.tsx').then((module) => ({ default: module.WorkspacePage })),
);

export function App() {
  useEffect(() => {
    const refresh = () => void refreshSession();
    refresh();
    window.addEventListener('online', refresh);
    return () => window.removeEventListener('online', refresh);
  }, []);
  return (
    <ErrorBoundary>
      <Tooltip.Provider delayDuration={400}>
        <Page />
        <Toasts />
      </Tooltip.Provider>
    </ErrorBoundary>
  );
}

function Page() {
  const route = parseRoute(usePath());
  const state = useStore(session);

  useEffect(() => {
    if (!('workspaceId' in route)) document.title = 'Syncboard';
  });

  if (route.page === 'demo') {
    return (
      <PageFrame wide>
        <h1 className="pt-4 pb-5 text-2xl font-semibold tracking-tight">
          Two devices and a server, in one page
        </h1>
        <Demo />
      </PageFrame>
    );
  }
  if (route.page === 'not-found') return <NotFound />;
  if (state.status === 'loading') return null;
  if (state.status === 'unreachable') return <WelcomePage me={null} />;

  const { me } = state;
  if (route.page === 'invite') return <InvitePage token={route.token} me={me} />;
  if (!me.user) return <WelcomePage me={me} />;
  if (route.page === 'home') return <WorkspacesPage me={me} />;

  const workspace = me.workspaces.find((item) => item.id === route.workspaceId);
  if (!workspace) return <NotFound />;
  return (
    <Suspense fallback={null}>
      <WorkspacePage
        key={workspace.id}
        route={route}
        workspace={workspace}
        user={me.user}
        me={me}
      />
    </Suspense>
  );
}

function NotFound() {
  return (
    <PageFrame>
      <h1 className="pt-8 pb-2 text-2xl font-semibold tracking-tight">Nothing here</h1>
      <p className="mb-5 text-soft">
        The link may be wrong, or you may not have access to this workspace.
      </p>
      <Link href="/" className="font-medium underline underline-offset-2">
        Go to your workspaces
      </Link>
    </PageFrame>
  );
}

class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="mx-auto max-w-lg p-8">
        <h1 className="mb-2 text-2xl font-semibold tracking-tight">Syncboard stopped working</h1>
        <p className="mb-5 text-soft">
          What you wrote is saved on this device. Reload to continue where you left off.
        </p>
        <Button tone="primary" onClick={() => location.reload()}>
          Reload
        </Button>
      </div>
    );
  }
}
