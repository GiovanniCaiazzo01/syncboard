import { loadConfig } from './config.ts';
import { startServer } from './server.ts';

const config = loadConfig(process.env);
const server = await startServer(config, {
  onLockLost() {
    // Another server may already be writing: nothing may be saved from here on.
    console.error('Lost the writer lock. Exiting.');
    process.exit(1);
  },
});
console.log(`Syncboard is running on ${config.PUBLIC_ORIGIN} (port ${server.port})`);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    const forced = setTimeout(() => process.exit(1), 10_000);
    server.close().then(
      () => {
        clearTimeout(forced);
        process.exit(0);
      },
      (error: unknown) => {
        console.error(error);
        process.exit(1);
      },
    );
  });
}
