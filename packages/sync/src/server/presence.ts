import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';

/** Wire-compatible with y-protocols/awareness, which the clients use. */
export interface PresenceEntry {
  clientId: number;
  clock: number;
  /** JSON; `null` means the client left. */
  state: Record<string, unknown> | null;
}

const MAX_ENTRIES_PER_MESSAGE = 16;

export function decodePresence(update: Uint8Array): PresenceEntry[] {
  const input = decoding.createDecoder(update);
  const count = decoding.readVarUint(input);
  if (count > MAX_ENTRIES_PER_MESSAGE) throw new Error('Too many presence entries');
  const entries: PresenceEntry[] = [];
  for (let i = 0; i < count; i++) {
    const clientId = decoding.readVarUint(input);
    const clock = decoding.readVarUint(input);
    const state: unknown = JSON.parse(decoding.readVarString(input));
    if (state !== null && (typeof state !== 'object' || Array.isArray(state))) {
      throw new Error('Presence state must be an object');
    }
    entries.push({ clientId, clock, state: state as PresenceEntry['state'] });
  }
  return entries;
}

export function encodePresence(entries: PresenceEntry[]): Uint8Array {
  const out = encoding.createEncoder();
  encoding.writeVarUint(out, entries.length);
  for (const entry of entries) {
    encoding.writeVarUint(out, entry.clientId);
    encoding.writeVarUint(out, entry.clock);
    encoding.writeVarString(out, JSON.stringify(entry.state));
  }
  return encoding.toUint8Array(out);
}
