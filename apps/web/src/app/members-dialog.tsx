import type { WorkspaceMember, WorkspaceSummary } from '@syncboard/server/api-types';
import { useCallback, useEffect, useState } from 'react';
import { api, messageOf } from '../lib/api.ts';
import { navigate } from '../lib/router.ts';
import { Avatar } from '../ui/avatar.tsx';
import { Button, TextInput } from '../ui/controls.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { refreshSession } from './session.ts';

export function MembersDialog(props: {
  workspace: WorkspaceSummary;
  userId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog
      title="Members"
      description="Everyone here can read and edit all tasks and documents in this workspace."
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <Members {...props} />
    </Dialog>
  );
}

function Members({ workspace, userId }: { workspace: WorkspaceSummary; userId: string }) {
  const [members, setMembers] = useState<WorkspaceMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const base = `/api/workspaces/${workspace.id}`;

  const load = useCallback(
    () => api<WorkspaceMember[]>('GET', `${base}/members`).then(setMembers),
    [base],
  );
  useEffect(() => {
    load().catch((reason: unknown) => setError(messageOf(reason)));
  }, [load]);

  const attempt = (action: () => Promise<void>) => () => {
    setError(null);
    action().catch((reason: unknown) => setError(messageOf(reason)));
  };
  const leaveWorkspace = async (path: string) => {
    await api('DELETE', path);
    navigate('/');
    await refreshSession();
  };

  return (
    <>
      <ul className="mb-4">
        {members?.map((member) => (
          <li key={member.id} className="flex h-10 items-center gap-2.5">
            <Avatar person={member} />
            <span className="flex-1 truncate">
              {member.name}
              {member.id === userId && <span className="text-soft"> (you)</span>}
            </span>
            {member.isOwner ? (
              <span className="text-soft">Owner</span>
            ) : (
              workspace.isOwner && (
                <Button
                  tone="danger"
                  className="h-7"
                  aria-label={`Remove ${member.name}`}
                  onClick={attempt(async () => {
                    await api('DELETE', `${base}/members/${member.id}`);
                    await load();
                  })}
                >
                  Remove
                </Button>
              )
            )}
          </li>
        ))}
        {!members && !error && (
          <li aria-busy="true" className="h-10 animate-pulse rounded-md bg-hover">
            <span className="sr-only">Loading members</span>
          </li>
        )}
      </ul>

      {inviteUrl ? (
        <div className="flex gap-2">
          <TextInput
            readOnly
            value={inviteUrl}
            aria-label="Invite link"
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button
            tone="primary"
            onClick={attempt(async () => {
              await navigator.clipboard.writeText(inviteUrl);
              setCopied(true);
            })}
          >
            {copied ? 'Copied' : 'Copy link'}
          </Button>
        </div>
      ) : (
        <Button
          tone="primary"
          onClick={attempt(async () => {
            const { url } = await api<{ url: string }>('POST', `${base}/invites`);
            setInviteUrl(url);
          })}
        >
          Create invite link
        </Button>
      )}
      {inviteUrl && (
        <p className="mt-2 text-soft">Anyone with this link can join. It works for 7 days.</p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-danger">
          {error}
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
        {confirming ? (
          <>
            <p className="w-full">
              {workspace.isOwner
                ? `Delete “${workspace.name}” with all its tasks and documents, for everyone? This cannot be undone.`
                : `Leave “${workspace.name}”? You need a new invite to come back.`}
            </p>
            <Button
              tone="danger"
              autoFocus
              onClick={attempt(() =>
                leaveWorkspace(workspace.isOwner ? base : `${base}/members/${userId}`),
              )}
            >
              {workspace.isOwner ? 'Delete workspace' : 'Leave workspace'}
            </Button>
            <Button onClick={() => setConfirming(false)}>Cancel</Button>
          </>
        ) : (
          <Button tone="danger" onClick={() => setConfirming(true)}>
            {workspace.isOwner ? 'Delete workspace…' : 'Leave workspace…'}
          </Button>
        )}
      </div>
    </>
  );
}
