import type { InviteResponse, MeResponse } from '@syncboard/server/api-types';
import { useEffect, useState } from 'react';
import { api, messageOf } from '../lib/api.ts';
import { navigate, paths } from '../lib/router.ts';
import { Button } from '../ui/controls.tsx';
import { FormError, PageFrame, SignIn } from './home-page.tsx';
import { refreshSession } from './session.ts';

export function InvitePage({ token, me }: { token: string; me: MeResponse }) {
  const [invite, setInvite] = useState<InviteResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<InviteResponse>('GET', `/api/invites/${token}`).then(setInvite, (reason: unknown) =>
      setError(messageOf(reason)),
    );
  }, [token]);

  const accept = async () => {
    const { workspaceId } = await api<{ workspaceId: string }>(
      'POST',
      `/api/invites/${token}/accept`,
    );
    await refreshSession();
    navigate(paths.board(workspaceId), { replace: true });
  };

  return (
    <PageFrame>
      <h1 className="pt-8 pb-3 text-2xl font-semibold tracking-tight">
        {invite ? `Join “${invite.workspaceName}”` : 'Workspace invite'}
      </h1>
      {invite && (
        <>
          <p className="mb-5 text-soft">You can read and edit all of its tasks and documents.</p>
          {me.user ? (
            <Button
              tone="primary"
              onClick={() => void accept().catch((reason: unknown) => setError(messageOf(reason)))}
            >
              Join as {me.user.name}
            </Button>
          ) : (
            <SignIn
              githubEnabled={me.githubEnabled}
              returnTo={`/invite/${token}`}
              onDone={accept}
            />
          )}
        </>
      )}
      <FormError text={error} />
    </PageFrame>
  );
}
