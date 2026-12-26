# 5. Deleting sets a date

**Decision.** Deleted tasks and documents get a `deletedAt` value and stay in the Yjs document.

**Why.** Removing a `Y.Map` also discards what others changed in it at the same time, without a trace.
This way a deleted task stays deleted, the edits survive, and restoring brings both back.

**Cost.** Deleted items take up space forever. Purging them safely requires knowing that no device
with older changes will come back, which nobody can know.
