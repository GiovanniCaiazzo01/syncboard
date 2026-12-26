import type { Connect } from '../client/transport.ts';
import { decodeClientMessage, decodeServerMessage } from '../protocol.ts';
import type { Scheduler } from '../scheduler.ts';
import type { Session, SessionInfo, SyncServer } from '../server/sync-server.ts';

export interface NetworkFaults {
  /** Probability that an update frame is delivered twice. */
  duplicate: number;
  /** Extra random delay for update frames, which lets them overtake each other. */
  reorderMs: number;
}

interface Link {
  /** Closes the connection; both sides find out. */
  cut: () => void;
  /** Frames vanish silently from now on, as on a dead Wi-Fi network. */
  blackhole: () => void;
}

/**
 * Connects clients to whatever server currently runs.
 *
 * A WebSocket never loses or reorders frames within a connection. This network
 * is harsher: `update` frames may be duplicated and may overtake each other.
 * Frames are only ever lost together with the connection that carried them.
 */
export class SimNetwork {
  server: SyncServer | null = null;
  private readonly scheduler: Scheduler;
  private readonly faults: NetworkFaults;
  private readonly links = new Set<Link>();

  constructor(scheduler: Scheduler, faults: NetworkFaults) {
    this.scheduler = scheduler;
    this.faults = faults;
  }

  cutAll(): void {
    for (const link of [...this.links]) link.cut();
  }

  /** A network interface for one device. */
  attach(info: SessionInfo): { connect: Connect; setOnline(online: boolean): void; stall(): void } {
    let online = true;
    let current: Link | null = null;

    const connect: Connect = (handlers) => {
      let open = true;
      let stalled = false;
      let session: Session | null = null;

      const link: Link = {
        cut: () => {
          if (!open) return;
          open = false;
          this.links.delete(link);
          session?.disconnect();
          handlers.onClose();
        },
        blackhole: () => {
          stalled = true;
        },
      };
      this.links.add(link);
      current = link;

      const lane = (deliver: (data: Uint8Array) => void, isUpdate: (data: Uint8Array) => boolean) =>
        this.lane((data) => {
          if (open && !stalled) deliver(data);
        }, isUpdate);
      const toServer = lane(
        (data) => session?.receive(data),
        (data) => decodeClientMessage(data).type === 'update',
      );
      const toClient = lane(
        (data) => handlers.onMessage(data),
        (data) => decodeServerMessage(data).type === 'update',
      );

      this.scheduler.after(this.latency(), () => {
        if (!open) return;
        if (!online || !this.server) return link.cut();
        session = this.server.connect(
          // The server closing its side reaches the client after what it sent before.
          { send: toClient, close: () => this.scheduler.after(200, link.cut) },
          info,
        );
        handlers.onOpen();
      });
      return { send: toServer, close: link.cut };
    };

    return {
      connect,
      setOnline(value) {
        online = value;
        if (!value) current?.cut();
      },
      stall: () => current?.blackhole(),
    };
  }

  /** One direction of a connection. Everything except updates keeps its order. */
  private lane(
    deliver: (data: Uint8Array) => void,
    isUpdate: (data: Uint8Array) => boolean,
  ): (data: Uint8Array) => void {
    let barrier = 0;
    let latest = 0;
    return (data) => {
      const now = this.scheduler.now();
      const schedule = (at: number) => {
        latest = Math.max(latest, at);
        this.scheduler.after(at - now, () => deliver(data));
      };
      const arrival = now + this.latency();
      if (isUpdate(data)) {
        const jitter = () => this.scheduler.random() * this.faults.reorderMs;
        schedule(Math.max(barrier, arrival) + jitter());
        if (this.scheduler.random() < this.faults.duplicate) {
          schedule(Math.max(barrier, arrival) + jitter());
        }
      } else {
        barrier = Math.max(latest, arrival);
        schedule(barrier);
      }
    };
  }

  private latency(): number {
    return 1 + this.scheduler.random() * 40;
  }
}
