/**
 * Names of the synchronized Yjs documents. The workspace id is part of every
 * name, so the server can authorize a subscription from the name alone.
 */
export type DocName = string;

export type ParsedDocName =
  | { kind: 'workspace'; workspaceId: string }
  | { kind: 'document'; workspaceId: string; documentId: string };

const ID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const PATTERN = new RegExp(`^(?:ws:(${ID})|doc:(${ID}):(${ID}))$`);

export const workspaceDocName = (workspaceId: string): DocName => `ws:${workspaceId}`;

export const documentDocName = (workspaceId: string, documentId: string): DocName =>
  `doc:${workspaceId}:${documentId}`;

export function parseDocName(name: string): ParsedDocName | null {
  const match = PATTERN.exec(name);
  if (!match) return null;
  const [, workspace, documentWorkspace, documentId] = match;
  if (workspace) return { kind: 'workspace', workspaceId: workspace };
  if (documentWorkspace && documentId) {
    return { kind: 'document', workspaceId: documentWorkspace, documentId };
  }
  return null;
}
