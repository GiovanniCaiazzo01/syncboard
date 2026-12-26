# 6. Our own IndexedDB adapter

**Decision.** About 120 lines instead of `y-indexeddb`.

**Why.** The app shows "Saved on this device" and must know when that is true. `y-indexeddb` does not
report when a write is committed. The adapter also stores, in the same transaction, that a change has
not been synced, so the status is right after a restart without a network.

**Cost.** Compaction and use from several tabs are ours to get right. Both have tests.
