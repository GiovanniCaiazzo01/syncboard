/** Durable storage on this device. */
export interface LocalStore {
  /**
   * `unsynced` is true when an earlier session stored changes here that the
   * server never confirmed.
   */
  load(doc: string): Promise<{ updates: Uint8Array[]; unsynced: boolean }>;
  /**
   * Resolves only after the write is committed. `unsynced` marks changes made
   * on this device; changes received from the server are already safe there.
   */
  append(doc: string, updates: Uint8Array[], options: { unsynced: boolean }): Promise<void>;
  /** The server holds everything this session wrote, and everything found by `load`. */
  markSynced(doc: string): Promise<void>;
  /** Erases a document from this device. */
  remove(doc: string): Promise<void>;
  close(): void;
}

/** Shares changes between tabs of the same browser, so they converge offline too. */
export interface PeerChannel {
  post(message: { doc: string; update: Uint8Array }): void;
  subscribe(listener: (message: { doc: string; update: Uint8Array }) => void): () => void;
  close(): void;
}
