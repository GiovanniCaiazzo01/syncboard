import type { MeResponse, WorkspaceSummary } from '@syncboard/server/api-types';
import { Suspense, lazy, useState, type FormEvent, type ReactNode } from 'react';
import { api, messageOf } from '../lib/api.ts';
import { navigate, paths } from '../lib/router.ts';
import { Button, TextInput } from '../ui/controls.tsx';
import { Link } from '../ui/link.tsx';
import { Logo } from '../ui/sync-mark.tsx';
import { refreshSession } from './session.ts';

const LazyDemo = lazy(() =>
  import('../demo/demo.tsx').then((module) => ({ default: module.Demo })),
);

export function Demo() {
  return (
    // As tall as the demo, so that nothing moves when it arrives.
    <Suspense fallback={<div className="h-[46rem]" />}>
      <LazyDemo />
    </Suspense>
  );
}

export function PageFrame({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="h-full overflow-y-auto">
      <div className={`mx-auto px-4 pb-16 sm:px-8 ${wide ? 'max-w-7xl' : 'max-w-lg'}`}>
        <header className="flex h-16 items-center">
          <Link href="/" className="flex items-center gap-2 rounded-md text-lg font-semibold">
            <Logo /> Syncboard
          </Link>
        </header>
        <main>{children}</main>
      </div>
    </div>
  );
}

/** For visitors: the demo is the explanation, so it comes first. */
export function WelcomePage({ me }: { me: MeResponse | null }) {
  const failed = new URLSearchParams(location.search).get('error') === 'signin';
  return (
    <PageFrame wide>
      <div className="grid items-end gap-x-12 gap-y-6 pt-6 pb-8 lg:grid-cols-[1fr_22rem]">
        <div>
          <h1 className="text-3xl leading-tight font-semibold tracking-tight">
            Tasks and docs that keep working when the network doesn’t
          </h1>
          <p className="mt-3 max-w-[62ch] text-lg text-soft">
            Everything you do is saved on your device first, then merged with your team’s work.
            Below are two devices and a server, running in this page. Try to make them disagree.
          </p>
        </div>
        {me ? (
          <SignIn githubEnabled={me.githubEnabled} returnTo="/" />
        ) : (
          <p role="status" className="text-soft">
            The server can’t be reached, so you can’t sign in right now. The demo below runs without
            it.
          </p>
        )}
      </div>
      {failed && (
        <p role="alert" className="mb-4 text-danger">
          GitHub sign-in did not complete. Try again, or continue as a guest.
        </p>
      )}
      <Demo />
    </PageFrame>
  );
}

export function SignIn({
  githubEnabled,
  returnTo,
  onDone,
}: {
  githubEnabled: boolean;
  returnTo: string;
  onDone?: () => Promise<void>;
}) {
  const { error, busy, submit } = useForm(async (data) => {
    await api('POST', '/api/auth/guest', { name: data.get('name') });
    if (onDone) return onDone();
    const workspace = await api<WorkspaceSummary>('POST', '/api/workspaces', {
      name: 'My workspace',
    });
    await refreshSession();
    navigate(paths.board(workspace.id));
  });
  return (
    <div>
      <form onSubmit={submit}>
        <label className="mb-1 block font-medium" htmlFor="guest-name">
          Your name
        </label>
        <div className="flex gap-2">
          <TextInput
            id="guest-name"
            name="name"
            required
            maxLength={80}
            autoComplete="given-name"
          />
          <Button type="submit" tone="primary" disabled={busy}>
            Continue as guest
          </Button>
        </div>
        <FormError text={error} />
      </form>
      <p className="mt-2 text-soft">
        Guest workspaces are deleted after 7 days.{' '}
        {githubEnabled && (
          <a
            href={`/api/auth/github?returnTo=${encodeURIComponent(returnTo)}`}
            className="font-medium text-ink underline underline-offset-2"
          >
            Sign in with GitHub
          </a>
        )}
      </p>
    </div>
  );
}

export function WorkspacesPage({ me }: { me: MeResponse }) {
  const { error, busy, submit } = useForm(async (data) => {
    const workspace = await api<WorkspaceSummary>('POST', '/api/workspaces', {
      name: data.get('name'),
    });
    await refreshSession();
    navigate(paths.board(workspace.id));
  });
  return (
    <PageFrame>
      <h1 className="pt-8 pb-3 text-2xl font-semibold tracking-tight">Workspaces</h1>
      {me.workspaces.length > 0 && (
        <ul className="mb-8 border-t border-line">
          {me.workspaces.map((workspace) => (
            <li key={workspace.id} className="border-b border-line">
              <Link
                href={paths.board(workspace.id)}
                className="flex items-center justify-between gap-4 px-2 py-3 font-medium hover:bg-hover"
              >
                <span className="truncate">{workspace.name}</span>
                {!workspace.isOwner && <span className="font-normal text-soft">Member</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={submit}>
        <label className="mb-1 block font-medium" htmlFor="workspace-name">
          New workspace
        </label>
        <div className="flex gap-2">
          <TextInput
            id="workspace-name"
            name="name"
            required
            maxLength={80}
            placeholder="Team or project name"
          />
          <Button type="submit" tone="primary" disabled={busy}>
            Create
          </Button>
        </div>
        <FormError text={error} />
      </form>
      {me.user?.isGuest && me.githubEnabled && (
        <p className="mt-8 text-soft">
          <a href="/api/auth/github" className="font-medium text-ink underline underline-offset-2">
            Sign in with GitHub
          </a>{' '}
          to keep your workspaces for good.
        </p>
      )}
      <p className="mt-8 text-soft">
        Curious how syncing works?{' '}
        <Link href="/demo" className="font-medium text-ink underline underline-offset-2">
          Open the demo
        </Link>
      </p>
    </PageFrame>
  );
}

export function FormError({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="mt-2 text-danger">
      {text}
    </p>
  ) : null;
}

export function useForm(run: (data: FormData) => Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    run(new FormData(event.currentTarget))
      .catch((reason: unknown) => setError(messageOf(reason)))
      .finally(() => setBusy(false));
  };
  return { error, busy, submit };
}
