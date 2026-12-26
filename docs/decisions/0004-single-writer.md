# 4. One server process per database

**Decision.** The server takes a PostgreSQL advisory lock when it starts, and exits if it loses it.

**Why.** Compaction replaces all stored updates of a document with the state in memory. A second
server with an older copy would erase changes. The simulator showed exactly this.

**Cost.** No horizontal scaling, and a few seconds of downtime per deployment, which clients bridge
by themselves. To scale, assign each document to one server and take the lock per document.
