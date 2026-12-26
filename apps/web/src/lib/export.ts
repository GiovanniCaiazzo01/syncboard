import type { WorkspaceSession } from '../sync/workspace-session.ts';

/** Everything this device holds of a workspace, for people who lost access to it. */
export function downloadLocalCopy({
  model,
  workspaceId,
  documentReplica,
}: Pick<WorkspaceSession, 'model' | 'workspaceId'> & {
  documentReplica: (id: string) => { doc: { getXmlFragment(name: string): unknown } };
}): void {
  const content = {
    workspaceId,
    tasks: model.listTasks().map((task) => ({
      ...task,
      description: String(model.getTaskDescription(task.id) ?? ''),
    })),
    documents: model.listDocuments().map((meta) => ({
      ...meta,
      content: String(documentReplica(meta.id).doc.getXmlFragment('content')),
    })),
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `syncboard-${workspaceId}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
