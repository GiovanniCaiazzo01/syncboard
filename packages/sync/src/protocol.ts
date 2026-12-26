import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';

/** Bumped on any incompatible change to the messages below. */
export const PROTOCOL_VERSION = 1;

/** Largest accepted frame. An offline backlog is sent as one frame, so this is generous. */
export const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

export const ERROR_CODES = [
  'unauthenticated',
  'forbidden',
  'version_mismatch',
  'too_large',
  'rate_limited',
  'limit_reached',
  'bad_message',
  'unavailable',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export type ClientMessage =
  | { type: 'hello'; protocolVersion: number; schemaVersion: number }
  | { type: 'subscribe'; doc: string; stateVector: Uint8Array }
  | { type: 'unsubscribe'; doc: string }
  /** `batchId` is echoed by the acknowledgement; it is unique per connection. */
  | { type: 'update'; doc: string; batchId: number; update: Uint8Array }
  | { type: 'awareness'; doc: string; update: Uint8Array }
  | { type: 'ping' };

export type ServerMessage =
  | { type: 'welcome'; sessionId: string }
  /** The state the client lacks, and the server's state vector so the client can reply in kind. */
  | { type: 'sync'; doc: string; update: Uint8Array; stateVector: Uint8Array }
  | { type: 'update'; doc: string; update: Uint8Array }
  /** Sent only once every change in the batch has been committed to durable storage. */
  | { type: 'ack'; doc: string; batchId: number }
  /** The server could not use a batch or lost its copy: subscribe again. */
  | { type: 'resync'; doc: string }
  | { type: 'awareness'; doc: string; update: Uint8Array }
  /** Without `doc`, the error concerns the whole connection. */
  | { type: 'error'; doc: string | null; code: ErrorCode }
  | { type: 'pong' };

const CLIENT_TYPES = ['hello', 'subscribe', 'unsubscribe', 'update', 'awareness', 'ping'] as const;
const SERVER_TYPES = [
  'welcome',
  'sync',
  'update',
  'ack',
  'resync',
  'awareness',
  'error',
  'pong',
] as const;

export class ProtocolError extends Error {
  override name = 'ProtocolError';
}

export function encodeClientMessage(message: ClientMessage): Uint8Array {
  const out = encoding.createEncoder();
  encoding.writeVarUint(out, CLIENT_TYPES.indexOf(message.type));
  switch (message.type) {
    case 'hello':
      encoding.writeVarUint(out, message.protocolVersion);
      encoding.writeVarUint(out, message.schemaVersion);
      break;
    case 'subscribe':
      encoding.writeVarString(out, message.doc);
      encoding.writeVarUint8Array(out, message.stateVector);
      break;
    case 'unsubscribe':
      encoding.writeVarString(out, message.doc);
      break;
    case 'update':
      encoding.writeVarString(out, message.doc);
      encoding.writeVarUint(out, message.batchId);
      encoding.writeVarUint8Array(out, message.update);
      break;
    case 'awareness':
      encoding.writeVarString(out, message.doc);
      encoding.writeVarUint8Array(out, message.update);
      break;
    case 'ping':
      break;
  }
  return encoding.toUint8Array(out);
}

export function decodeClientMessage(data: Uint8Array): ClientMessage {
  return decode(data, (input): ClientMessage => {
    const type = CLIENT_TYPES[decoding.readVarUint(input)];
    switch (type) {
      case 'hello':
        return {
          type,
          protocolVersion: decoding.readVarUint(input),
          schemaVersion: decoding.readVarUint(input),
        };
      case 'subscribe':
        return { type, doc: decoding.readVarString(input), stateVector: readBytes(input) };
      case 'unsubscribe':
        return { type, doc: decoding.readVarString(input) };
      case 'update':
        return {
          type,
          doc: decoding.readVarString(input),
          batchId: decoding.readVarUint(input),
          update: readBytes(input),
        };
      case 'awareness':
        return { type, doc: decoding.readVarString(input), update: readBytes(input) };
      case 'ping':
        return { type };
      default:
        throw new ProtocolError('Unknown client message type');
    }
  });
}

export function encodeServerMessage(message: ServerMessage): Uint8Array {
  const out = encoding.createEncoder();
  encoding.writeVarUint(out, SERVER_TYPES.indexOf(message.type));
  switch (message.type) {
    case 'welcome':
      encoding.writeVarString(out, message.sessionId);
      break;
    case 'sync':
      encoding.writeVarString(out, message.doc);
      encoding.writeVarUint8Array(out, message.update);
      encoding.writeVarUint8Array(out, message.stateVector);
      break;
    case 'update':
    case 'awareness':
      encoding.writeVarString(out, message.doc);
      encoding.writeVarUint8Array(out, message.update);
      break;
    case 'ack':
      encoding.writeVarString(out, message.doc);
      encoding.writeVarUint(out, message.batchId);
      break;
    case 'resync':
      encoding.writeVarString(out, message.doc);
      break;
    case 'error':
      encoding.writeVarString(out, message.doc ?? '');
      encoding.writeVarUint(out, ERROR_CODES.indexOf(message.code));
      break;
    case 'pong':
      break;
  }
  return encoding.toUint8Array(out);
}

export function decodeServerMessage(data: Uint8Array): ServerMessage {
  return decode(data, (input): ServerMessage => {
    const type = SERVER_TYPES[decoding.readVarUint(input)];
    switch (type) {
      case 'welcome':
        return { type, sessionId: decoding.readVarString(input) };
      case 'sync':
        return {
          type,
          doc: decoding.readVarString(input),
          update: readBytes(input),
          stateVector: readBytes(input),
        };
      case 'update':
      case 'awareness':
        return { type, doc: decoding.readVarString(input), update: readBytes(input) };
      case 'ack':
        return { type, doc: decoding.readVarString(input), batchId: decoding.readVarUint(input) };
      case 'resync':
        return { type, doc: decoding.readVarString(input) };
      case 'error': {
        const doc = decoding.readVarString(input);
        const code = ERROR_CODES[decoding.readVarUint(input)];
        if (!code) throw new ProtocolError('Unknown error code');
        return { type, doc: doc === '' ? null : doc, code };
      }
      case 'pong':
        return { type };
      default:
        throw new ProtocolError('Unknown server message type');
    }
  });
}

/** Copies, because the decoder returns a view that would pin the whole frame in memory. */
const readBytes = (input: decoding.Decoder): Uint8Array =>
  decoding.readVarUint8Array(input).slice();

function decode<T>(data: Uint8Array, read: (input: decoding.Decoder) => T): T {
  const input = decoding.createDecoder(data);
  let message: T;
  try {
    message = read(input);
  } catch (cause) {
    if (cause instanceof ProtocolError) throw cause;
    throw new ProtocolError('Malformed message', { cause });
  }
  if (decoding.hasContent(input)) throw new ProtocolError('Trailing bytes');
  return message;
}
