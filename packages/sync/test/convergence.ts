import { describe, expect, it } from 'vitest';
import { simulate } from './simulation.ts';

const SCENARIOS = Number(process.env['SCENARIOS'] ?? 1000);
const FIRST_SEED = Number(process.env['FIRST_SEED'] ?? 1);
const CHUNK = 25;

/** Vitest runs files in parallel, so the seeds are split over a few files. */
export function defineConvergenceShard(shard: number, shards: number): void {
  const seeds: number[] = [];
  for (let i = shard - 1; i < SCENARIOS; i += shards) seeds.push(FIRST_SEED + i);

  describe(`randomized convergence, shard ${shard} of ${shards}`, () => {
    for (let i = 0; i < seeds.length; i += CHUNK) {
      const chunk = seeds.slice(i, i + CHUNK);
      it(`seeds ${chunk[0]} to ${chunk.at(-1)}`, { timeout: 60_000 }, async () => {
        for (const seed of chunk) {
          const result = await simulate({ seed });
          // Guards against a simulation that silently stops doing anything.
          expect(result.operations).toBeGreaterThan(10);
          expect(result.syncedChecks).toBeGreaterThan(0);
        }
      });
    }
  });
}
