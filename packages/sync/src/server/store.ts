/** Durable storage for document updates. One server process owns all writes. */
export interface DocStore {
  /** Everything stored for a document, in any order. */
  load(doc: string): Promise<{ updates: Uint8Array[] }>;
  /** Resolves only once the updates are committed. All or nothing. */
  append(doc: string, updates: Uint8Array[]): Promise<void>;
  /** Atomically replaces everything stored for the document with `state`. */
  compact(doc: string, state: Uint8Array): Promise<void>;
}
