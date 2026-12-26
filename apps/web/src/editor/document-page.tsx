import type { DocumentMeta } from '@syncboard/domain';
import type { Replica } from '@syncboard/sync';
import { Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { navigate, paths } from '../lib/router.ts';
import { useWorkspace } from '../sync/hooks.ts';
import type { WorkspaceSession } from '../sync/workspace-session.ts';
import { IconButton } from '../ui/controls.tsx';
import { showToast } from '../ui/toasts.tsx';
import { TitleField } from '../ui/title-field.tsx';
import { Editor } from './editor.tsx';

export const CONTENT_FIELD = 'content';

export function deleteDocument(workspace: WorkspaceSession, meta: DocumentMeta): void {
  workspace.model.deleteDocument(meta.id);
  showToast({
    text: `Deleted “${meta.title || 'Untitled'}”`,
    action: { label: 'Undo', run: () => workspace.model.restoreDocument(meta.id) },
  });
}

export function DocumentPage({ meta }: { meta: DocumentMeta }) {
  const workspace = useWorkspace();
  const [replica] = useState<Replica>(() => workspace.documentReplica(meta.id));
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let current = true;
    void replica.ready.then(() => current && setLoaded(true));
    // Carets in this document need an identity in its own awareness.
    return () => {
      current = false;
      replica.awareness.setLocalStateField('cursor', null);
    };
  }, [replica]);

  return (
    <div className="h-full overflow-y-auto">
      <article className="mx-auto flex min-h-full max-w-[46rem] flex-col px-5 pt-8 pb-24 sm:px-8">
        <div className="mb-3 flex items-start gap-2">
          <TitleField
            value={meta.title}
            onCommit={(title) => workspace.model.renameDocument(meta.id, title)}
            aria-label="Document title"
            placeholder="Untitled"
            maxLength={500}
            autoFocus={meta.title === ''}
            className="min-w-0 flex-1 rounded-sm bg-transparent text-2xl font-semibold tracking-tight outline-none"
          />
          <IconButton
            label="Delete document"
            onClick={() => {
              navigate(paths.board(workspace.workspaceId));
              deleteDocument(workspace, meta);
            }}
          >
            <Trash2 size={15} />
          </IconButton>
        </div>
        {loaded ? (
          <Editor
            fragment={replica.doc.getXmlFragment(CONTENT_FIELD)}
            awareness={replica.awareness}
            label="Document content"
            placeholder="Write something"
          />
        ) : (
          <div aria-busy="true" aria-label="Loading document" className="space-y-3 pt-12">
            {['w-11/12', 'w-full', 'w-3/5'].map((width) => (
              <div key={width} className={`h-4 animate-pulse rounded bg-hover ${width}`} />
            ))}
          </div>
        )}
      </article>
    </div>
  );
}
