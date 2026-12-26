import { expect, it } from 'vitest';
import { simulate } from './simulation.ts';

it('replays a seed identically', async () => {
  const first = await simulate({ seed: 4242 });
  const second = await simulate({ seed: 4242 });
  expect(second).toEqual(first);
});

it('converges with five devices', async () => {
  for (let seed = 1; seed <= 10; seed++) await simulate({ seed, devices: 5, steps: 80 });
}, 30_000);
