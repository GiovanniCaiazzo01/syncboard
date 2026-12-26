import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The simulator is CPU-bound: more workers than this only compete.
  test: { maxWorkers: 4, include: ['test/**/*.test.ts'] },
});
