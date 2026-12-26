# Architecture

## Documents

A workspace is several Yjs documents, not one:

- `ws:<workspace>` holds all tasks, and the list of documents with their titles
- `doc:<workspace>:<document>` holds the text of one document

One document for everything would mean loading every text to show the board. The names contain the
workspace, so the server can authorize a subscription from the name alone.

Each task is one `Y.Map` under a stable id, with one key per property. That is why a rename and a
move merge, and why a task can never be in two columns. The description is a nested
`Y.XmlFragment`, edited by the same editor as documents.

## The path of an edit

1. A command changes the Yjs document. The UI updates at once.
2. The change is written to IndexedDB. When that transaction completes, it is **saved on this
   device**. Other tabs get it through a `BroadcastChannel`, also offline.
3. Independently, changes of the last 25 ms are merged into a batch and sent with a batch id.
4. The server's room applies the batch, and queues whatever it changed.
5. One statement commits everything queued since the previous commit.
6. Only now does the room forward the change to others and acknowledge the batch. When no batch is
   outstanding, the client shows **Synced**.

## Connecting

The client sends the state vector of each document. The server answers with what the client lacks and
its own state vector, and the client answers with what the server lacks. That last message is a batch
like any other, so work done offline is acknowledged the same way.

Every batch is idempotent. The client can therefore throw away its whole connection state when a
connection ends, and simply start over.

## When things fail

| Failure                           | What happens                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------- |
| Connection dies silently          | A ping after 15 s of silence, reconnection 10 s later                               |
| Server is killed                  | Unacknowledged batches are part of the next exchange                                |
| Database write fails              | The room is discarded, and clients exchange state with a fresh one loaded from disk |
| An update lacks its predecessors  | It is not acknowledged; the client is told to exchange state again                  |
| IndexedDB is unavailable          | The app keeps working and says that this browser saves nothing                      |
| Client and server versions differ | The server refuses, and the app offers to reload                                    |

## Trust

The server checks who may open a document, the origin of requests, message sizes and rates. It also
stamps names on presence, so nobody can pose as somebody else there.

It does not look inside updates. Any member can change anything in a workspace, and `createdBy` is
what a client claimed. Removing a member closes their subscriptions at once, but cannot erase the copy
on their device.

## Storage

`document_updates` holds Yjs updates. After 200 of them, or when a document has been idle for 30
seconds, one row with the merged state replaces them. Each document has one authoritative copy in
server memory, so exactly one server may run per database. An advisory lock enforces it: see
[decision 4](decisions/0004-single-writer.md).
