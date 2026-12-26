import type { PeerChannel } from './local-store.ts';

type Message = { doc: string; update: Uint8Array };

export function broadcastPeerChannel(name: string): PeerChannel {
  const channel = new BroadcastChannel(name);
  return {
    post: (message) => channel.postMessage(message),
    subscribe(listener) {
      const handle = (event: MessageEvent<Message>) => listener(event.data);
      channel.addEventListener('message', handle);
      return () => channel.removeEventListener('message', handle);
    },
    close: () => channel.close(),
  };
}
