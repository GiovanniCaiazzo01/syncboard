export interface TransportHandlers {
  onOpen(): void;
  onMessage(data: Uint8Array): void;
  /** Called exactly once, also when the connection never opened. */
  onClose(): void;
}

export interface Transport {
  send(data: Uint8Array): void;
  close(): void;
}

export type Connect = (handlers: TransportHandlers) => Transport;

export function webSocketTransport(url: string): Connect {
  return (handlers) => {
    const socket = new WebSocket(url);
    socket.binaryType = 'arraybuffer';
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      handlers.onClose();
    };
    socket.onopen = () => {
      if (!closed) handlers.onOpen();
    };
    socket.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      if (!closed) handlers.onMessage(new Uint8Array(event.data));
    };
    socket.onclose = close;
    return {
      send: (data) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(data as Uint8Array<ArrayBuffer>);
      },
      close: () => {
        socket.close();
        // The close event can take a minute on a dead network. Don't wait for it.
        close();
      },
    };
  };
}
