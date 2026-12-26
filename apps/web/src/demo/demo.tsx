import { Play, Power, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Board } from '../board/board.tsx';
import { CONTENT_FIELD } from '../editor/document-page.tsx';
import { Editor } from '../editor/editor.tsx';
import { useStore } from '../lib/store.ts';
import {
  WorkspaceContext,
  useSyncSnapshot,
  useSyncValue,
  useTasks,
  useWorkspace,
} from '../sync/hooks.ts';
import { EventLog, OfflineSwitch } from '../sync/inspector.tsx';
import { SyncStatusLabel } from '../sync/sync-status.tsx';
import type { WorkspaceSession } from '../sync/workspace-session.ts';
import { Avatar } from '../ui/avatar.tsx';
import { Button, cx } from '../ui/controls.tsx';
import { TitleField } from '../ui/title-field.tsx';
import { DemoWorld } from './demo-world.ts';

interface Step {
  text: string;
  run: (world: DemoWorld) => void;
}

const SCENARIO: Step[] = [
  {
    text: 'Alice and Bob both lose their connection.',
    run: ({ alice, bob }) => {
      alice.setOffline(true);
      bob.setOffline(true);
    },
  },
  {
    text: 'Alice moves “Fix login bug” to Done and edits the spec.',
    run: (world) => {
      world.alice.model.moveTask(world.taskId, 'done');
      world.write(world.alice, 'expire after 30 minutes', ' of inactivity');
    },
  },
  {
    text: 'Bob renames the same task and edits the same sentence.',
    run: (world) => {
      world.bob.model.renameTask(world.taskId, 'Fix login redirect loop');
      world.write(world.bob, 'Sessions', ' and refresh tokens');
    },
  },
  { text: 'Alice reconnects.', run: ({ alice }) => alice.setOffline(false) },
  { text: 'Bob reconnects.', run: ({ bob }) => bob.setOffline(false) },
  { text: 'Both have the new name, the new column and both edits.', run: () => {} },
];
const STEP_MS = 2200;

export function Demo() {
  const [world, setWorld] = useState<DemoWorld | null>(null);
  const [round, setRound] = useState(0);

  useEffect(() => {
    const next = new DemoWorld();
    // The world owns timers and connections, so it has to be created and destroyed
    // by an effect. One extra render at startup is the price.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWorld(next);
    return () => {
      setWorld(null);
      next.destroy();
    };
  }, [round]);

  // Reserves the space, so that nothing jumps when the demo appears.
  if (!world) return <div className="h-[46rem]" />;
  return <Stage key={round} world={world} onReset={() => setRound(round + 1)} />;
}

function Stage({ world, onReset }: { world: DemoWorld; onReset: () => void }) {
  const serverUp = useStore(world.serverUp);
  const ready = useStore(world.ready);
  const [step, setStep] = useState(-1);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const play = (index: number) => {
    const current = SCENARIO[index];
    if (!current) return;
    setStep(index);
    current.run(world);
    timer.current = window.setTimeout(() => play(index + 1), STEP_MS);
  };

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-canvas">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-side px-4 py-2.5">
        <p role="status" className="min-w-0 flex-1 basis-64">
          {SCENARIO[step]?.text ?? 'Edit either side, cut the network, or crash the server.'}
        </p>
        {step < 0 ? (
          <Button tone="primary" disabled={!ready} onClick={() => play(0)}>
            <Play size={14} /> Play the offline scenario
          </Button>
        ) : (
          <Button onClick={onReset}>
            <RotateCcw size={14} /> Start over
          </Button>
        )}
        <Button onClick={() => (serverUp ? world.crashServer() : world.startServer())}>
          <Power size={14} className={serverUp ? 'text-synced' : 'text-danger'} />
          {serverUp ? 'Crash the server' : 'Restart the server'}
        </Button>
      </div>
      <div className="grid lg:grid-cols-2">
        {[world.alice, world.bob].map((session, index) => (
          <WorkspaceContext key={session.user.id} value={session}>
            <Device
              session={session}
              world={world}
              className={index === 0 ? 'border-line max-lg:border-b lg:border-r' : ''}
            />
          </WorkspaceContext>
        ))}
      </div>
    </div>
  );
}

function Device(props: { session: WorkspaceSession; world: DemoWorld; className: string }) {
  const { session, world } = props;
  const status = useSyncValue((snapshot) => snapshot.status);
  const [selected, setSelected] = useState(world.taskId);
  const task = useTasks().find((item) => item.id === selected);
  const [replica] = useState(() => session.documentReplica(world.documentId));
  const { name } = session.user;

  return (
    <section
      aria-label={`${name}'s device`}
      data-device={session.user.id}
      className={cx('flex min-w-0 flex-col', props.className)}
    >
      <div className="flex h-12 items-center gap-2 border-b border-line px-3">
        <Avatar person={session.user} />
        <h2 className="font-semibold">{name}</h2>
        <SyncStatusLabel status={status} className="ml-2 flex-1 text-soft" />
        <OfflineSwitch label="Network" />
      </div>
      <div className="h-64">
        <Board compact selectedId={selected} onOpen={setSelected} />
      </div>
      <div className="flex h-10 items-center gap-3 border-y border-line px-3">
        <span className="shrink-0 text-soft">Selected task</span>
        {task ? (
          <TitleField
            key={task.id}
            value={task.title}
            onCommit={(title) => session.model.renameTask(task.id, title)}
            aria-label={`Rename the selected task as ${name}`}
            maxLength={500}
            className="h-7 w-full rounded-sm bg-transparent outline-none"
          />
        ) : (
          <span className="text-soft">None</span>
        )}
      </div>
      <h3 className="px-3 pt-3 text-soft">Session spec</h3>
      <Editor
        fragment={replica.doc.getXmlFragment(CONTENT_FIELD)}
        awareness={replica.awareness}
        label={`Session spec, edited by ${name}`}
        placeholder="Write something"
        toolbar={false}
        className="min-h-28 px-3 pb-4"
      />
      <Messages />
    </section>
  );
}

function Messages() {
  const { user } = useWorkspace();
  const [open, setOpen] = useState(false);
  return (
    <details
      className="border-t border-line bg-side"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer px-3 py-2 text-soft -outline-offset-2 hover:text-ink">
        Messages between {user.name} and the server
      </summary>
      {open && <LiveLog />}
    </details>
  );
}

function LiveLog() {
  return <EventLog events={useSyncSnapshot().events} className="h-44" />;
}
