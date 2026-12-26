import type { Extensions } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import StarterKit from '@tiptap/starter-kit';

/**
 * Everything that defines which content is valid. Changing it means raising
 * SCHEMA_VERSION in @syncboard/domain: a client that does not know a node type
 * deletes it for everybody (see test/editor-conflicts.test.ts).
 */
export function schemaExtensions(): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      // History is replaced by collaborative undo.
      undoRedo: false,
      link: { openOnClick: false, defaultProtocol: 'https' },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
  ];
}
