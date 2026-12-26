# Limits

What Syncboard does not promise. Each merge result below is an assertion in
[`editor-conflicts.test.ts`](../apps/web/test/editor-conflicts.test.ts) or
[`conflicts.test.ts`](../packages/domain/test/conflicts.test.ts), not a guess.

## Same result does not mean right result

Yjs guarantees that everybody ends up with the same text. It merges characters and does not know what
anybody meant. Starting from `Hello brave world`, with both people offline:

| Alice                 | Bob                      | Everybody gets                                      |
| --------------------- | ------------------------ | --------------------------------------------------- |
| splits after "Hello"  | types NEW before "world" | `Hello NEW` / `brave world`                         |
| splits after "Hello"  | splits after "Hello"     | `Hello` / `brave world` / `brave world`             |
| makes it a heading    | types NEW before "brave" | heading `Hello brave world`, then a paragraph `NEW` |
| deletes the paragraph | types in it              | nothing: Bob's words are gone                       |

The cause: the editor stores a split or a change of type as deleting and inserting, not as a change
to the paragraph. Edits within a paragraph, including formatting, merge well.

## One value wins

When two people change the same title or move the same task, one change wins. Which one depends on
Yjs client ids, **not on who was last**. It is the same everywhere, but it can look arbitrary. Clocks
of offline devices cannot be trusted, so "the last one wins" would only look more reasonable.

Deleting a task or a document keeps it hidden and restorable, so edits made elsewhere at the same time
are not lost.

## This device is not a backup

Browsers may clear local data when space runs out, and Safari does so after seven days without a
visit. Changes are safe from that only once they are synced.

## Size

- Deleted text leaves a trace. Every reconnection sends the list of all deletions in a document,
  because a state vector cannot express them. After 100,000 edits that is about 35 kB.
- One server process handles everything. There is no horizontal scaling.
- Limits: 100 MB and 500 documents per workspace, 8 MB per message.
