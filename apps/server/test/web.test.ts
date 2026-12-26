import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startServer, type RunningServer } from '../src/server.ts';
import { createDatabase, testConfig } from './helpers.ts';

let server: RunningServer;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'syncboard-web-'));
  await mkdir(join(dir, 'assets'));
  await writeFile(join(dir, 'index.html'), '<title>Syncboard</title>');
  await writeFile(join(dir, 'assets', 'app-123.js'), 'export {}');
  server = await startServer({ ...testConfig(await createDatabase()), WEB_DIR: dir });
});
afterAll(async () => {
  await server.close();
  await rm(dir, { recursive: true });
});

const get = (path: string) => fetch(`http://127.0.0.1:${server.port}${path}`);

it('serves the app for every page, always revalidated', async () => {
  for (const path of ['/', '/w/abc', '/invite/token']) {
    const reply = await get(path);
    expect(await reply.text()).toContain('Syncboard');
    expect(reply.headers.get('cache-control')).toBe('no-cache');
    expect(reply.headers.get('content-security-policy')).toContain("default-src 'self'");
  }
});

it('caches assets for good, but never a missing one', async () => {
  const found = await get('/assets/app-123.js');
  expect(found.headers.get('cache-control')).toContain('immutable');
  const missing = await get('/assets/app-old.js');
  expect(missing.status).toBe(404);
  expect(missing.headers.get('cache-control')).toBeNull();
});

it('keeps the API and files outside the folder out of reach', async () => {
  expect((await get('/api/nope')).headers.get('content-type')).toContain('json');
  for (const path of ['/..%2f..%2fetc%2fpasswd', '/assets/..%2f..%2f..%2fetc%2fpasswd']) {
    expect(await (await get(path)).text()).not.toContain('root:');
  }
});
