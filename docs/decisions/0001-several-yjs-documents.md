# 1. Several Yjs documents per workspace

**Decision.** One document for tasks and the document list, and one for each text.

**Why.** Yjs loads and syncs whole documents. With a single one, opening the board would load every
text ever written, and one large document would slow down everything else.

**Cost.** Changes to two documents are not atomic. A new document can appear in the list a moment
before its text. The client keeps all documents subscribed, so that ones never opened are there
offline, too.
