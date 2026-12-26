// What a document costs as its history grows: one person types, and sometimes
// goes back to delete, one character per transaction.
import * as Y from 'yjs';
import { createRandom } from '@syncboard/sync/testing';
import { percentiles, report, round } from './lib.ts';

const results = [];
for (const edits of [1_000, 10_000, 100_000]) {
  const random = createRandom(1);
  const doc = new Y.Doc();
  const text = new Y.XmlText();
  doc.getXmlFragment('content').insert(0, [text]);
  const updates: Uint8Array[] = [];
  doc.on('update', (update: Uint8Array) => updates.push(update));

  let cursor = 0;
  for (let i = 0; i < edits; i++) {
    if (random() < 0.02) cursor = Math.floor(random() * text.length);
    if (random() < 0.12 && cursor > 0) text.delete(--cursor, 1);
    else text.insert(cursor++, 'abcdefghij klmnop'[Math.floor(random() * 17)]!);
  }

  const snapshot = Y.encodeStateAsUpdate(doc);
  const time = (run: () => void) => {
    const samples: number[] = [];
    for (let i = 0; i < 15; i++) {
      const start = performance.now();
      run();
      samples.push(performance.now() - start);
    }
    return percentiles(samples).p50;
  };
  results.push({
    edits,
    characters: text.length,
    bytesPerUpdate: round(updates.reduce((sum, u) => sum + u.byteLength, 0) / updates.length),
    snapshotKB: round(snapshot.byteLength / 1024),
    // The server compacts after 200 updates, the browser after 100.
    loadSnapshotMs: time(() => Y.applyUpdate(new Y.Doc(), snapshot)),
    loadSnapshotAnd200UpdatesMs: time(() => {
      const copy = new Y.Doc();
      copy.transact(() => {
        Y.applyUpdate(copy, snapshot);
        for (const update of updates.slice(-200)) Y.applyUpdate(copy, update);
      });
    }),
    reconnectMessageBytes: Y.encodeStateAsUpdate(doc, Y.encodeStateVector(doc)).byteLength,
  });
}
await report('document-growth', results);
