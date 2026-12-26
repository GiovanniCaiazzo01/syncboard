# 2. "Synced" means committed

**Decision.** Clients number their batches. The server acknowledges a batch, forwards it, or includes
it in a reply only after PostgreSQL has committed it. This is a protocol of our own on top of Yjs
updates, not `y-websocket` or Hocuspocus.

**Why.** Existing providers report that a message was delivered. If the server dies right after, the
interface has lied. Two shortcuts do not work:

- _Comparing state vectors._ Deletions do not appear in them. A client that only deleted something
  would believe it was synced. The simulator catches a version that does this.
- _Trusting the client's own record of being clean._ A server restored from a backup may lack
  changes that were acknowledged long ago. So after connecting, a client is not synced until its
  first exchange is acknowledged.

**Cost.** Other people see a change one commit later, a few milliseconds. All changes that arrive
during a commit share the next one, so load does not multiply it.
