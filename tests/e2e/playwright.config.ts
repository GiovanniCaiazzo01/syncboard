import { defineConfig, devices } from '@playwright/test';

const port = 4310;
/** Set to test a server that is already running, such as the Docker image. */
const running = process.env['BASE_URL'];

export default defineConfig({
  testDir: '.',
  fullyParallel: true,
  workers: process.env['CI'] ? 2 : 4,
  retries: process.env['CI'] ? 1 : 0,
  forbidOnly: Boolean(process.env['CI']),
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: running ?? `http://localhost:${port}`,
    trace: 'retain-on-failure',
    actionTimeout: 7_000,
  },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'firefox', use: devices['Desktop Firefox'], testMatch: 'collaboration.spec.ts' },
  ],
  ...(!running && {
    webServer: {
      // The production build with a temporary database. Run `pnpm build` first.
      command: 'node ../../apps/server/scripts/preview.ts',
      env: { PORT: String(port) },
      url: `http://localhost:${port}/healthz`,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
  }),
});
