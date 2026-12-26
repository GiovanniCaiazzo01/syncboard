// The demo as a static site: no server, no accounts, nothing stored.
import { Tooltip } from 'radix-ui';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { applyTheme } from '../lib/preferences.ts';
import '../styles.css';
import { Logo } from '../ui/sync-mark.tsx';
import { Toasts } from '../ui/toasts.tsx';
import { Demo } from './demo.tsx';

const REPOSITORY = 'https://github.com/GiovanniCaiazzo01/syncboard';
const link = 'font-medium text-ink underline underline-offset-2';

function Site() {
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-7xl px-4 pb-16 sm:px-8">
        <header className="flex h-16 items-center justify-between">
          <span className="flex items-center gap-2 text-lg font-semibold">
            <Logo /> Syncboard
          </span>
          <a href={REPOSITORY} className={link}>
            Source on GitHub
          </a>
        </header>
        <main>
          <h1 className="pt-6 text-3xl leading-tight font-semibold tracking-tight">
            Tasks and docs that keep working when the network doesn’t
          </h1>
          <p className="mt-3 mb-8 max-w-[68ch] text-lg text-soft">
            Below are two devices and a server, all running in this page with the sync code of the
            real app. Try to make them disagree.
          </p>
          <Demo />
          <p className="mt-6 max-w-[68ch] text-soft">
            Here the server keeps its data in memory, and reloading starts over. The real one stores
            everything in PostgreSQL before it reports “Synced”.{' '}
            <a href={`${REPOSITORY}/blob/main/docs/case-study.md`} className={link}>
              Read how that works
            </a>
          </p>
        </main>
      </div>
    </div>
  );
}

applyTheme();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Tooltip.Provider delayDuration={400}>
      <Site />
      <Toasts />
    </Tooltip.Provider>
  </StrictMode>,
);
