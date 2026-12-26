import { Collaboration } from '@tiptap/extension-collaboration';
import { CollaborationCaret } from '@tiptap/extension-collaboration-caret';
import { Placeholder } from '@tiptap/extension-placeholder';
import {
  EditorContent,
  useEditor,
  useEditorState,
  type Editor as TiptapEditor,
} from '@tiptap/react';
import {
  Bold,
  Code,
  Heading1,
  Heading2,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  Redo2,
  SquareCode,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import type { Awareness } from 'y-protocols/awareness';
import type * as Y from 'yjs';
import { personColor } from '../lib/person.ts';
import { useWorkspace } from '../sync/hooks.ts';
import { IconButton, cx } from '../ui/controls.tsx';
import { schemaExtensions } from './schema.ts';

export interface EditorProps {
  fragment: Y.XmlFragment;
  awareness: Awareness;
  label: string;
  placeholder: string;
  toolbar?: boolean;
  className?: string;
}

export function Editor({
  fragment,
  awareness,
  label,
  placeholder,
  toolbar = true,
  className,
}: EditorProps) {
  const { user } = useWorkspace();
  const editor = useEditor(
    {
      extensions: [
        ...schemaExtensions(),
        Placeholder.configure({ placeholder }),
        Collaboration.configure({ fragment }),
        CollaborationCaret.configure({ provider: { awareness }, user, render: renderCaret }),
      ],
      editorProps: {
        attributes: {
          class: 'prose',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': label,
        },
      },
      // Unknown content is refused by the server's version check. If some gets
      // through anyway, stop before the editor deletes it for everybody.
      enableContentCheck: true,
      onContentError: ({ editor: broken }) => broken.setEditable(false),
    },
    [fragment, awareness],
  );

  return (
    <div className={cx('flex min-h-0 flex-1 flex-col', className)}>
      {toolbar && <Toolbar editor={editor} />}
      <EditorContent editor={editor} className="flex-1 cursor-text pt-3 *:min-h-full" />
    </div>
  );
}

/**
 * The name is drawn by CSS from an attribute. As text it would become part of the
 * document for screen readers and when copying.
 */
function renderCaret(state: Record<string, unknown>): HTMLElement {
  const caret = document.createElement('span');
  caret.className = 'remote-caret';
  caret.style.setProperty('--person', personColor(String(state['id'])));
  caret.dataset['name'] = typeof state['name'] === 'string' ? state['name'] : 'Someone';
  return caret;
}

interface Tool {
  label: string;
  shortcut: string;
  icon: LucideIcon;
  isActive?: (editor: TiptapEditor) => boolean;
  run: (editor: TiptapEditor) => void;
}

const TOOLS: Tool[][] = [
  [
    {
      label: 'Heading 1',
      shortcut: 'Ctrl Alt 1',
      icon: Heading1,
      isActive: (e) => e.isActive('heading', { level: 1 }),
      run: (e) => e.chain().focus().toggleHeading({ level: 1 }).run(),
    },
    {
      label: 'Heading 2',
      shortcut: 'Ctrl Alt 2',
      icon: Heading2,
      isActive: (e) => e.isActive('heading', { level: 2 }),
      run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
    },
  ],
  [
    {
      label: 'Bold',
      shortcut: 'Ctrl B',
      icon: Bold,
      isActive: (e) => e.isActive('bold'),
      run: (e) => e.chain().focus().toggleBold().run(),
    },
    {
      label: 'Italic',
      shortcut: 'Ctrl I',
      icon: Italic,
      isActive: (e) => e.isActive('italic'),
      run: (e) => e.chain().focus().toggleItalic().run(),
    },
    {
      label: 'Inline code',
      shortcut: 'Ctrl E',
      icon: Code,
      isActive: (e) => e.isActive('code'),
      run: (e) => e.chain().focus().toggleCode().run(),
    },
  ],
  [
    {
      label: 'Bulleted list',
      shortcut: 'Ctrl Shift 8',
      icon: List,
      isActive: (e) => e.isActive('bulletList'),
      run: (e) => e.chain().focus().toggleBulletList().run(),
    },
    {
      label: 'Numbered list',
      shortcut: 'Ctrl Shift 7',
      icon: ListOrdered,
      isActive: (e) => e.isActive('orderedList'),
      run: (e) => e.chain().focus().toggleOrderedList().run(),
    },
    {
      label: 'Checklist',
      shortcut: 'Ctrl Shift 9',
      icon: ListChecks,
      isActive: (e) => e.isActive('taskList'),
      run: (e) => e.chain().focus().toggleTaskList().run(),
    },
    {
      label: 'Code block',
      shortcut: 'Ctrl Alt C',
      icon: SquareCode,
      isActive: (e) => e.isActive('codeBlock'),
      run: (e) => e.chain().focus().toggleCodeBlock().run(),
    },
  ],
  [
    {
      label: 'Undo',
      shortcut: 'Ctrl Z',
      icon: Undo2,
      run: (e) => e.chain().focus().undo().run(),
    },
    {
      label: 'Redo',
      shortcut: 'Ctrl Shift Z',
      icon: Redo2,
      run: (e) => e.chain().focus().redo().run(),
    },
  ],
];

const isMac = navigator.platform.startsWith('Mac');
const shortcutText = (keys: string) =>
  isMac
    ? keys.replace('Ctrl', '⌘').replace('Alt', '⌥').replace('Shift', '⇧').replaceAll(' ', '')
    : keys.replaceAll(' ', '+');

function Toolbar({ editor }: { editor: TiptapEditor }) {
  const active = useEditorState({
    editor,
    selector: ({ editor: e }) =>
      TOOLS.flat()
        .filter((tool) => tool.isActive?.(e))
        .map((tool) => tool.label)
        .join(),
  }).split(',');

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      className="sticky top-0 z-10 -mx-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-canvas py-1"
      onKeyDown={(event) => {
        // One tab stop, arrows inside: the usual pattern for toolbars.
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        const buttons = [...event.currentTarget.querySelectorAll('button')];
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        buttons[(index + step + buttons.length) % buttons.length]?.focus();
      }}
    >
      {TOOLS.map((group, groupIndex) => (
        <div key={groupIndex} className="flex gap-0.5">
          {group.map(({ label, shortcut, icon: Icon, isActive, run }, index) => (
            <IconButton
              key={label}
              label={label}
              shortcut={shortcutText(shortcut)}
              tabIndex={groupIndex === 0 && index === 0 ? 0 : -1}
              {...(isActive ? { 'aria-pressed': active.includes(label) } : {})}
              // Keeps the selection in the text.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => run(editor)}
            >
              <Icon size={16} />
            </IconButton>
          ))}
        </div>
      ))}
    </div>
  );
}
