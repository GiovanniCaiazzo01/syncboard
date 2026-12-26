import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { MAX_MESSAGE_BYTES, type SyncServer } from '@syncboard/sync';
import { parse } from 'hono/utils/cookie';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Accounts } from '../accounts.ts';
import { SESSION_COOKIE, sessionKey } from './app.ts';

const HEARTBEAT_MS = 30_000;
/** A client this far behind is not reading. It can catch up by reconnecting. */
const MAX_BUFFERED_BYTES = 4 * MAX_MESSAGE_BYTES;

export function attachWebSocket(
  http: Server,
  options: { sync: SyncServer; accounts: Accounts; publicOrigin: string },
): { close(): void } {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });
  const alive = new WeakSet<WebSocket>();

  const upgrade = async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const reject = (status: string) =>
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    if (request.url !== '/sync') return reject('404 Not Found');
    // Browsers send cookies with cross-site WebSocket requests, so check who asks.
    if (request.headers.origin !== options.publicOrigin) return reject('403 Forbidden');
    const token = parse(request.headers.cookie ?? '', SESSION_COOKIE)[SESSION_COOKIE];
    const user = token ? await options.accounts.findSession(token) : null;

    wss.handleUpgrade(request, socket, head, (ws) => {
      alive.add(ws);
      const session = options.sync.connect(
        {
          send(data) {
            if (ws.bufferedAmount > MAX_BUFFERED_BYTES) ws.terminate();
            else ws.send(data);
          },
          close: () => ws.close(),
        },
        {
          userId: user?.id ?? '',
          ...(token ? { key: sessionKey(token) } : {}),
          identity: { id: user?.id, name: user?.name, avatarUrl: user?.avatarUrl ?? null },
        },
      );
      // A browser cannot read the status of a refused upgrade, so the reason has
      // to be sent over an accepted connection.
      if (!user) {
        session.send({ type: 'error', doc: null, code: 'unauthenticated' });
        session.disconnect();
        return;
      }
      ws.on('message', (data: Buffer) => {
        alive.add(ws);
        session.receive(new Uint8Array(data));
      });
      ws.on('pong', () => alive.add(ws));
      ws.on('close', () => session.disconnect());
      ws.on('error', () => session.disconnect());
    });
  };

  http.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on('error', () => socket.destroy());
    upgrade(request, socket, head).catch((error: unknown) => {
      console.error('WebSocket upgrade failed', error);
      socket.destroy();
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.delete(ws)) ws.terminate();
      else ws.ping();
    }
  }, HEARTBEAT_MS);

  return {
    close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
