import type { SessionUser, WorkspaceSummary } from '@syncboard/server/api-types';
import {
  Check,
  ChevronsUpDown,
  FileText,
  LogOut,
  Moon,
  Plus,
  Search,
  SquareKanban,
  Users,
} from 'lucide-react';
import { DropdownMenu } from 'radix-ui';
import { useStore } from '../lib/store.ts';
import { setTheme, theme, type Theme } from '../lib/preferences.ts';
import { navigate, paths, type Route } from '../lib/router.ts';
import { useDocuments } from '../sync/hooks.ts';
import { Avatar } from '../ui/avatar.tsx';
import { IconButton, cx, menuContent, menuItem } from '../ui/controls.tsx';
import { Link } from '../ui/link.tsx';

const row =
  'flex h-8 items-center gap-2 rounded-md px-2 text-left transition-colors duration-150 hover:bg-hover aria-[current=page]:bg-hover aria-[current=page]:font-medium pointer-coarse:h-10';

const THEMES: [Theme, string][] = [
  ['system', 'Match system'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];

export function Sidebar(props: {
  route: Route;
  workspace: WorkspaceSummary;
  workspaces: WorkspaceSummary[];
  user: SessionUser;
  open: boolean;
  onClose: () => void;
  onSearch: () => void;
  onMembers: () => void;
  onNewDocument: () => void;
  onSignOut: () => void;
}) {
  const { route, workspace, user } = props;
  const documents = useDocuments();
  const currentTheme = useStore(theme);
  return (
    <>
      {props.open && (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-black/35 md:hidden"
          onClick={props.onClose}
        />
      )}
      <nav
        aria-label="Workspace"
        onClick={(event) => (event.target as HTMLElement).closest('a') && props.onClose()}
        className={cx(
          'flex w-60 shrink-0 flex-col border-r border-line bg-side p-2 max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-30 max-md:w-72 max-md:shadow-pop max-md:transition-[translate,visibility] max-md:duration-200',
          !props.open && 'max-md:invisible max-md:-translate-x-full',
        )}
      >
        <DropdownMenu.Root>
          <DropdownMenu.Trigger className={cx(row, 'font-semibold')}>
            <span className="flex-1 truncate">{workspace.name}</span>
            <ChevronsUpDown
              size={14}
              className="shrink-0 text-soft"
              aria-label="Switch workspace"
            />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              className={cx(menuContent, 'max-w-72')}
              align="start"
              sideOffset={4}
            >
              {props.workspaces.map((item) => (
                <DropdownMenu.Item
                  key={item.id}
                  className={menuItem}
                  onSelect={() => navigate(paths.board(item.id))}
                >
                  <span className="flex-1 truncate">{item.name}</span>
                  {item.id === workspace.id && <Check size={14} aria-label="Current" />}
                </DropdownMenu.Item>
              ))}
              <DropdownMenu.Separator className="my-1 h-px bg-line" />
              <DropdownMenu.Item className={menuItem} onSelect={() => navigate('/')}>
                <Plus size={14} /> New workspace
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>

        <button type="button" className={cx(row, 'mt-1')} onClick={props.onSearch}>
          <Search size={15} className="text-soft" aria-hidden />
          <span className="flex-1">Search</span>
          <kbd className="font-sans text-soft pointer-coarse:hidden">
            {navigator.platform.startsWith('Mac') ? '⌘K' : 'Ctrl+K'}
          </kbd>
        </button>
        <Link
          href={paths.board(workspace.id)}
          className={row}
          aria-current={route.page === 'board' ? 'page' : undefined}
        >
          <SquareKanban size={15} className="text-soft" aria-hidden />
          Board
        </Link>

        <div className="mt-4 flex items-center justify-between pb-0.5 pl-2">
          <h2 className="font-medium text-soft">Documents</h2>
          <IconButton label="New document" shortcut="D" onClick={props.onNewDocument}>
            <Plus size={15} />
          </IconButton>
        </div>
        <ul className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-2">
          {documents.map((meta) => (
            <li key={meta.id}>
              <Link
                href={paths.document(workspace.id, meta.id)}
                className={row}
                aria-current={
                  route.page === 'document' && route.documentId === meta.id ? 'page' : undefined
                }
              >
                <FileText size={15} className="shrink-0 text-soft" aria-hidden />
                <span className="truncate">{meta.title || 'Untitled'}</span>
              </Link>
            </li>
          ))}
          {documents.length === 0 && (
            <li className="px-2 py-1 text-soft">Specs, notes and decisions live here.</li>
          )}
        </ul>

        {workspace.expiresAt && (
          <p className="px-2 pb-2 text-soft">
            Guest workspace. It is deleted on{' '}
            {new Date(workspace.expiresAt).toLocaleDateString('en', {
              month: 'long',
              day: 'numeric',
            })}
            .
          </p>
        )}
        <button type="button" className={row} onClick={props.onMembers}>
          <Users size={15} className="text-soft" aria-hidden />
          Members and invites
        </button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger className={row}>
            <Avatar person={user} className="-ml-0.5 size-5" />
            <span className="flex-1 truncate">{user.name}</span>
            <ChevronsUpDown size={14} className="shrink-0 text-soft" aria-label="Account menu" />
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content className={menuContent} align="start" side="top" sideOffset={4}>
              <DropdownMenu.Label className="flex items-center gap-2 px-2 py-1 text-xs text-soft">
                <Moon size={12} /> Theme
              </DropdownMenu.Label>
              <DropdownMenu.RadioGroup
                value={currentTheme}
                onValueChange={(value) => setTheme(value as Theme)}
              >
                {THEMES.map(([value, label]) => (
                  <DropdownMenu.RadioItem key={value} value={value} className={menuItem}>
                    <span className="flex-1">{label}</span>
                    <DropdownMenu.ItemIndicator>
                      <Check size={14} />
                    </DropdownMenu.ItemIndicator>
                  </DropdownMenu.RadioItem>
                ))}
              </DropdownMenu.RadioGroup>
              <DropdownMenu.Separator className="my-1 h-px bg-line" />
              <DropdownMenu.Item className={menuItem} onSelect={props.onSignOut}>
                <LogOut size={14} /> Sign out
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </nav>
    </>
  );
}
