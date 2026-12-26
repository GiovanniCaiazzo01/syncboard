import { defineConfig, devices } from '@playwright/test';

const port = 4310;
const demoPort = 4311;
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
    { name: 'chromium', use: devices['Desktop Chrome'], testIgnore: 'demo-site.spec.ts' },
    { name: 'firefox', use: devices['Desktop Firefox'], testMatch: 'collaboration.spec.ts' },
    ...(running
      ? []
      : [
          {
            name: 'demo site',
            use: {
              ...devices['Desktop Chrome'],
              baseURL: `http://localhost:${demoPort}/syncboard/`,
            },
            testMatch: 'demo-site.spec.ts',
          },
        ]),
  ],
  // Both serve production builds: run `pnpm build` first.
  webServer: running
    ? []
    : [
        {
          // With a temporary database.
          command: 'node ../../apps/server/scripts/preview.ts',
          env: { PORT: String(port) },
          url: `http://localhost:${port}/healthz`,
          gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
        },
        {
          // In a subfolder, as on GitHub Pages.
          command: `node node_modules/vite/bin/vite.js preview -c vite.demo.config.ts --base /syncboard/ --strictPort --port ${demoPort}`,
          cwd: '../../apps/web',
          url: `http://localhost:${demoPort}/syncboard/`,
        },
      ],
});
