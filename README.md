# Syncboard

[![CI](https://github.com/GiovanniCaiazzo01/syncboard/actions/workflows/ci.yml/badge.svg)](https://github.com/GiovanniCaiazzo01/syncboard/actions/workflows/ci.yml)

Tasks and documents for engineering teams that keep working when the network doesn't.

Everything you do is saved on your device first, then merged with your team's work. Two people can
edit the same task and the same sentence offline, reconnect in any order, and end up with the same
result.

![Alice and Bob, both offline, have edited the same task and the same sentence](docs/images/demo.png)

**[Open the live demo](https://giovannicaiazzo01.github.io/syncboard/)** and press _Play the offline
scenario_. It runs two devices and a server inside one browser tab, with the same sync code as
production. You can cut either network, or crash the server.

## What it does

- A board with tasks, and rich-text documents with live carets
- Full offline use: open, edit, reload and restart without a network
- A status that means something: **Synced** appears only once PostgreSQL has committed your change
- Sync Inspector: every message, batch and byte, with a switch to simulate a lost network
- Guest access, optional GitHub sign-in, and invite links
- Keyboard operation throughout: `Ctrl/⌘ K` for commands, `1` `2` `3` to move a task

## What is hard about it

Yjs merges concurrent edits. It does not tell you when a change is safe, what to do when a write
fails halfway, or how to know that your own code around it is right. That part is this project:

| Problem                                     | Answer                                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| When may the app say "Synced"?              | [After a durable acknowledgement](docs/decisions/0002-durable-acknowledgements.md), never on delivery                             |
| How do you test every bad network?          | [A deterministic simulator](docs/decisions/0003-deterministic-simulation.md) that runs the real client and server on virtual time |
| How do you know the tests can fail?         | [Planted bugs](packages/sync/scripts/mutants.mjs) that the simulator has to catch                                                 |
| What if the server is killed while writing? | A [test](apps/server/test/crash.test.ts) that does exactly that, repeatedly, to a real process                                    |
| What do CRDTs _not_ solve?                  | [The limits](docs/limits.md), each one pinned down by a test                                                                      |

The [case study](docs/case-study.md) tells the story, including the bugs these tools found.

## How it is built

```mermaid
flowchart LR
  subgraph Browser
    UI["React UI"] --> Model["Domain commands"] --> Yjs["Yjs document"]
    Yjs <--> IDB[("IndexedDB")]
    Yjs <--> Client["Sync client"]
    SW["Service worker"] -. "app files" .-> UI
  end
  Client <-- "WebSocket" --> Room
  subgraph Server["Node.js"]
    Room["Room, one per document"] --> Queue["Group commit"]
  end
  Queue --> PG[("PostgreSQL")]
```

| Folder            | Contents                                                           |
| ----------------- | ------------------------------------------------------------------ |
| `packages/domain` | Tasks, documents and conflict policies on top of Yjs               |
| `packages/sync`   | Protocol, client, server room and simulator. No React, no database |
| `apps/server`     | HTTP, WebSocket, accounts and PostgreSQL storage                   |
| `apps/web`        | React app                                                          |
| `tests/e2e`       | Playwright tests against the production build                      |
| `benchmarks`      | Load, document growth and browser measurements                     |

More in [docs/architecture.md](docs/architecture.md).

## Measured

On a laptop (Intel i5-1135G7), with [method and limits](docs/benchmarks.md):

|                                                   |       Target | Result |
| ------------------------------------------------- | -----------: | -----: |
| Edit visible on 19 other devices, 80 edits/s      | p95 < 200 ms |  45 ms |
| Moving a task on a board of 1,000, input to paint |  p95 < 50 ms |  32 ms |
| Starting offline with 1,000 tasks                 |        < 1 s | 0.72 s |
| Randomized convergence scenarios per test run     |        1,000 |  1,000 |

## Working on it

Needs Node.js 24 and pnpm 12. PostgreSQL is downloaded as a development dependency, so Docker is
not needed.

```sh
pnpm install
pnpm dev            # web on :5173, server on :8787, database in .data/
pnpm check          # formatting, lint, types
pnpm test           # unit, simulation, database and crash tests
pnpm test:mutants   # checks that the simulator catches planted bugs
pnpm test:e2e       # Chromium and Firefox; first run: pnpm --filter @syncboard/e2e exec playwright install
pnpm bench          # rewrites benchmarks/results
```

A failing simulation prints its seed. `FIRST_SEED=1234 SCENARIOS=1 pnpm --filter @syncboard/sync test`
replays it exactly.

To run it for real, see [docs/deployment.md](docs/deployment.md).

## License

[MIT](LICENSE)
