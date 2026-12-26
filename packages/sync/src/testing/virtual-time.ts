import type { Scheduler } from '../scheduler.ts';

/** mulberry32: small, fast, and identical on every platform. */
export function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Timer {
  at: number;
  order: number;
  fn: () => void;
}

/** A clock that only moves when told to. Timers due at the same time run in creation order. */
export class VirtualTime implements Scheduler {
  readonly random: () => number;
  private time = 0;
  private order = 0;
  private timers: Timer[] = [];

  constructor(random: () => number) {
    this.random = random;
  }

  now(): number {
    return this.time;
  }

  after(ms: number, fn: () => void): () => void {
    const timer: Timer = { at: this.time + Math.max(0, ms), order: this.order++, fn };
    this.timers.push(timer);
    return () => {
      const index = this.timers.indexOf(timer);
      if (index >= 0) this.timers.splice(index, 1);
    };
  }

  /** Runs everything due in the next `ms`, letting promises settle after each timer. */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    await settlePromises();
    for (;;) {
      let next: Timer | undefined;
      for (const timer of this.timers) {
        if (timer.at > end) continue;
        if (!next || timer.at < next.at || (timer.at === next.at && timer.order < next.order)) {
          next = timer;
        }
      }
      if (!next) break;
      this.timers.splice(this.timers.indexOf(next), 1);
      this.time = next.at;
      next.fn();
      await settlePromises();
    }
    this.time = end;
  }
}

/** Runs once the whole microtask queue is empty. */
const settlePromises = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
