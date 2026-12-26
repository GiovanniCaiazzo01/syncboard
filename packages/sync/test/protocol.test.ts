import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ERROR_CODES,
  ProtocolError,
  decodeClientMessage,
  decodeServerMessage,
  encodeClientMessage,
  encodeServerMessage,
  type ClientMessage,
  type ServerMessage,
} from '../src/index.ts';

const doc = fc.string({ minLength: 1, unit: 'grapheme' });
const bytes = fc.uint8Array({ maxLength: 200 });
const type = <T extends string>(value: T) => fc.constant(value);

const clientMessage: fc.Arbitrary<ClientMessage> = fc.oneof(
  fc.record({ type: type('hello'), protocolVersion: fc.nat(), schemaVersion: fc.nat() }),
  fc.record({ type: type('subscribe'), doc, stateVector: bytes }),
  fc.record({ type: type('unsubscribe'), doc }),
  fc.record({ type: type('update'), doc, batchId: fc.nat(), update: bytes }),
  fc.record({ type: type('awareness'), doc, update: bytes }),
  fc.record({ type: type('ping') }),
);

const serverMessage: fc.Arbitrary<ServerMessage> = fc.oneof(
  fc.record({ type: type('welcome'), sessionId: fc.string() }),
  fc.record({ type: type('sync'), doc, update: bytes, stateVector: bytes }),
  fc.record({ type: type('update'), doc, update: bytes }),
  fc.record({ type: type('ack'), doc, batchId: fc.nat() }),
  fc.record({ type: type('resync'), doc }),
  fc.record({ type: type('awareness'), doc, update: bytes }),
  fc.record({
    type: type('error'),
    doc: fc.option(doc),
    code: fc.constantFrom(...ERROR_CODES),
  }),
  fc.record({ type: type('pong') }),
);

describe('protocol', () => {
  it('round-trips every message', async () => {
    await fc.assert(
      fc.property(clientMessage, (m) => {
        expect(decodeClientMessage(encodeClientMessage(m))).toEqual(m);
      }),
    );
    await fc.assert(
      fc.property(serverMessage, (m) => {
        expect(decodeServerMessage(encodeServerMessage(m))).toEqual(m);
      }),
    );
  });

  it('answers garbage with a ProtocolError and nothing else', async () => {
    await fc.assert(
      fc.property(bytes, (data) => {
        for (const decode of [decodeClientMessage, decodeServerMessage]) {
          try {
            decode(data);
          } catch (error) {
            expect(error).toBeInstanceOf(ProtocolError);
          }
        }
      }),
      { numRuns: 2000 },
    );
  });
});
