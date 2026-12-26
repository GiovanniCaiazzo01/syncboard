# Benchmarks

`pnpm bench` runs all three and rewrites [`benchmarks/results`](../benchmarks/results). The numbers
here are from 26 December 2026, on an Intel i5-1135G7 laptop (4 cores, 15 GB) with Linux, Node.js 26
and Chromium 161.

## Server load

20 people rename random tasks on one board of 200, together 80 edits per second for 15 seconds after
a warm-up. The clients share one process, the server has its own, and PostgreSQL runs with default
durability.

|                                      |   p50 |   p95 |   p99 |
| ------------------------------------ | ----: | ----: | ----: |
| Edit until visible on another device | 35 ms | 45 ms | 51 ms |
| Edit until confirmed durable         | 37 ms | 48 ms | 54 ms |

Of that, 25 ms are the deliberate delay that batches keystrokes. The server used 12% of one core and
146 MB of memory.

**Not covered:** network latency, which comes on top, and many workspaces at once.

## Browser, 1,000 tasks

The production build. Input latency is what the browser's Event Timing API reports, which rounds to
8 ms. Interactions under 16 ms are counted as 16.

|                                                       |     p50 |     p95 |
| ----------------------------------------------------- | ------: | ------: |
| Moving a task with the keyboard, until painted        |   32 ms |   32 ms |
| Typing a character in a document, until painted       |   16 ms |   32 ms |
| Frame time while dragging a task                      | 16.7 ms | 16.7 ms |
| Starting without a network, until all tasks are there |  685 ms |  718 ms |

The first version was far slower: adding a task took about 14 ms more for every 100 tasks on the
board. Each card had its own drag subscription and its own menu. Now the board uses the browser's
drag and drop, and a card's menu exists from its first use.

**Not covered:** slow phones, and a cold browser process.

## Document growth

One person types and deletes, one character at a time.

|   Edits |         Text | Stored | Loading it | Reconnecting without changes |
| ------: | -----------: | -----: | ---------: | ---------------------------: |
|   1,000 |    746 chars |   4 kB |       2 ms |                       0.3 kB |
|  10,000 |  7,624 chars |  43 kB |       7 ms |                       2.8 kB |
| 100,000 | 76,018 chars | 468 kB |      52 ms |                        35 kB |

A document costs about six times its text. The last column is the price of never missing a deletion:
see [limits](limits.md#size).
