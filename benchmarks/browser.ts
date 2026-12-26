// The production build in Chromium, on a board with 1,000 tasks.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import { freePort } from '../apps/server/scripts/postgres.ts';
import { percentiles, report, round, sleep } from './lib.ts';

const TASKS = 1_000;
const port = await freePort();
const origin = `http://localhost:${port}`;
const preview = fileURLToPath(new URL('../apps/server/scripts/preview.ts', import.meta.url));
const server = spawn(process.execPath, [preview], {
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'inherit'],
});
process.on('exit', () => server.kill('SIGTERM'));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(1));
await new Promise((resolve) => server.stdout.once('data', resolve));
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
let page = await context.newPage();
page.setDefaultTimeout(20_000);
const step = (name: string) => console.error(`${round(performance.now() / 1000)}s ${name}`);

/** Input to the next painted frame, as the browser reports it for INP (8 ms steps). */
async function interactions(target: Page, types: string[], run: () => Promise<void>) {
  await target.evaluate((wanted) => {
    const log: number[] = ((window as { log?: number[] }).log = []);
    const perInteraction = new Map<number, number>();
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEventTiming & {
        interactionId: number;
      })[]) {
        if (!entry.interactionId || !wanted.includes(entry.name)) continue;
        if (!perInteraction.has(entry.interactionId)) log.push(entry.duration);
        perInteraction.set(entry.interactionId, entry.duration);
      }
    }).observe({
      type: 'event',
      durationThreshold: 16,
      buffered: false,
    } as PerformanceObserverInit);
  }, types);
  await run();
  await sleep(300);
  return target.evaluate(() => (window as { log?: number[] }).log!);
}
/** Interactions under 16 ms are not reported at all; count them as 16. */
const pad = (samples: number[], total: number) => [
  ...samples,
  ...Array<number>(Math.max(0, total - samples.length)).fill(16),
];

step('sign in');
await page.goto(origin);
await page.getByLabel('Your name').fill('Bench');
await page.getByRole('button', { name: 'Continue as guest' }).click();
const field = page.getByLabel('New task in Todo');
await field.waitFor();
step('create tasks');
// Through the UI, but without waiting for a frame between tasks.
await field.evaluate(async (input: HTMLInputElement, count) => {
  const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
  for (let i = 0; i < count; i++) {
    value.set!.call(input, `Task ${i}`);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
    input.form!.requestSubmit();
    if (i % 25 === 0) await new Promise((resolve) => setTimeout(resolve));
  }
}, TASKS);
await page.waitForFunction((n) => document.querySelectorAll('[data-task]').length === n, TASKS);
await page.locator('[data-status=synced]').waitFor();
await page.evaluate(async () => void (await navigator.serviceWorker.ready));

step('move tasks');
const MOVES = 40;
await page.locator('[data-task]').nth(5).focus();
const moves = await interactions(page, ['keydown'], async () => {
  for (let i = 0; i < MOVES; i++) {
    await page.keyboard.press(String((i % 2) + 2));
    await sleep(70);
  }
});

step('drag a task');
const DRAG_FRAMES = 90;
const card = (await page.locator('[data-column=todo] [data-task]').nth(3).boundingBox())!;
await page.mouse.move(card.x + 20, card.y + 10);
await page.mouse.down();
const frames = page.evaluate(
  (count) =>
    new Promise<number[]>((resolve) => {
      const times: number[] = [];
      let last = performance.now();
      const next = (now: number) => {
        times.push(now - last);
        last = now;
        if (times.length < count) requestAnimationFrame(next);
        else resolve(times.slice(1));
      };
      requestAnimationFrame(next);
    }),
  DRAG_FRAMES,
);
for (let i = 0; i < 90; i++) await page.mouse.move(card.x + 20 + i * 8, card.y + 10 + i * 3);
const dragFrames = await frames;
await page.mouse.up();

step('type in a document');
await page.getByRole('button', { name: 'New document' }).click();
await page.getByLabel('Document content').click();
const TEXT = 'The quick brown fox jumps over the lazy dog. '.repeat(3);
const typing = await interactions(page, ['keydown'], async () => {
  await page.keyboard.type(TEXT, { delay: 25 });
});
await page.locator('[data-status=synced]').waitFor();
const boardUrl = page.url().split('/d/')[0]!;
const memoryMB = await page.evaluate(
  () =>
    (performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize /
    2 ** 20,
);

step('start offline');
const openings: number[] = [];
await context.setOffline(true);
for (let i = 0; i < 12; i++) {
  await page.close();
  page = await context.newPage();
  await page.goto(boardUrl, { waitUntil: 'commit' });
  openings.push(
    await page.evaluate(
      (count) =>
        new Promise<number>((resolve) => {
          const check = () => {
            if (document.querySelectorAll('[data-task]').length < count)
              requestAnimationFrame(check);
            // Time since navigation started, including the service worker.
            else requestAnimationFrame(() => resolve(performance.now()));
          };
          check();
        }),
      TASKS,
    ),
  );
}

await report('browser', {
  tasks: TASKS,
  browser: `Chromium ${browser.version()}`,
  moveTaskToPaintMs: percentiles(pad(moves, MOVES)),
  typeCharacterToPaintMs: percentiles(pad(typing, TEXT.length)),
  dragFrameMs: percentiles(dragFrames),
  offlineStartMs: percentiles(openings),
  heapMB: round(memoryMB),
});
await browser.close();
const exited = new Promise((resolve) => server.once('exit', resolve));
server.kill('SIGTERM');
await exited;
process.exit(0);
