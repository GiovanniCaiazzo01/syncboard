import type { LucideIcon } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useId, useMemo, useRef, useState } from 'react';
import { cx } from '../ui/controls.tsx';

export interface Command {
  id: string;
  label: string;
  icon: LucideIcon;
  shortcut?: string;
  /** Hidden until something is typed. */
  searchOnly?: boolean;
  run: () => void;
}

const MAX_RESULTS = 50;

export function CommandMenu(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  commands: () => Command[];
}) {
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/25" />
        <Dialog.Content
          aria-describedby={undefined}
          // A command decides where focus goes next.
          onCloseAutoFocus={(event) => event.preventDefault()}
          className="fixed top-[14vh] left-1/2 z-40 w-[min(36rem,calc(100vw-2rem))] -translate-x-1/2 animate-pop overflow-hidden rounded-xl border border-line bg-raised shadow-pop"
        >
          <Dialog.Title className="sr-only">Search and commands</Dialog.Title>
          <Palette commands={props.commands} close={() => props.onOpenChange(false)} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function Palette(props: { commands: () => Command[]; close: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [commands] = useState(props.commands);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();

  const results = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return commands
      .filter((command) =>
        words.length === 0
          ? !command.searchOnly
          : words.every((word) => command.label.toLowerCase().includes(word)),
      )
      .slice(0, MAX_RESULTS);
  }, [commands, query]);

  const select = (index: number) => {
    setActive(index);
    list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  };
  const run = (command: Command | undefined) => {
    if (!command) return;
    props.close();
    // After the dialog has let go of the focus.
    setTimeout(command.run);
  };

  return (
    <>
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls={id}
        aria-activedescendant={results[active] ? `${id}-${active}` : undefined}
        aria-label="Search tasks, documents and commands"
        placeholder="Search tasks, documents and commands"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (results.length === 0) return;
            const step = event.key === 'ArrowDown' ? 1 : -1;
            select((active + step + results.length) % results.length);
          } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            run(results[active]);
          }
        }}
        className="h-12 w-full border-b border-line bg-transparent px-4 text-lg outline-none"
      />
      <ul
        ref={list}
        id={id}
        role="listbox"
        aria-label="Results"
        className="max-h-[22rem] overflow-y-auto p-1.5"
      >
        {results.map(({ label, icon: Icon, shortcut, id: key }, index) => (
          <li
            key={key}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === active}
            onPointerMove={() => setActive(index)}
            onClick={() => run(results[index])}
            className={cx(
              'flex h-9 items-center gap-2.5 rounded-md px-2.5',
              index === active && 'bg-hover',
            )}
          >
            <Icon size={15} className="shrink-0 text-soft" aria-hidden />
            <span className="flex-1 truncate">{label}</span>
            {shortcut && <kbd className="font-sans text-soft">{shortcut}</kbd>}
          </li>
        ))}
      </ul>
      {results.length === 0 && (
        <p role="status" className="px-4 pb-5 text-soft">
          Nothing matches “{query}”.
        </p>
      )}
    </>
  );
}
