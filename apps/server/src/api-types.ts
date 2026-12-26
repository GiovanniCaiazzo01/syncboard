/** Shapes of the HTTP API. The web app imports these as types only. */
export interface SessionUser {
  id: string;
  name: string;
  avatarUrl: string | null;
  isGuest: boolean;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  isOwner: boolean;
  /** Guest workspaces are deleted at this time. */
  expiresAt: string | null;
}

export interface WorkspaceMember {
  id: string;
  name: string;
  avatarUrl: string | null;
  isOwner: boolean;
}

export interface MeResponse {
  user: SessionUser | null;
  workspaces: WorkspaceSummary[];
  githubEnabled: boolean;
}

export interface InviteResponse {
  workspaceId: string;
  workspaceName: string;
}
