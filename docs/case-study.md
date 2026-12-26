# Case study: earning the word "Synced"

Yjs makes it easy to build an editor that two people can use at once. The difficult question starts
after that: when the app says "Synced", what exactly has it promised?

In most demos the answer is "the message was sent". Syncboard promises that the change is on the
server's disk. This is what it took to make that true, and to have reasons to believe it.

## A promise you can test

The promise fits in one sentence: _whenever a device shows "Synced", the server's disk holds
everything that device has._ So a test can check it. Not once, but every time the status changes,
while everything around it breaks.

Client and server know nothing of real clocks, sockets or databases. They get them as parameters. In
tests, a simulator provides all of them, and a seed decides when messages arrive, when the network
stalls and when the server dies. A minute of trouble takes milliseconds, and any failure can be
replayed from its seed.

## What it found

**"Synced" a moment too early.** The client remembered on disk whether it had unsent changes. After a
restart with a clean record, it showed "Synced" as soon as the server's state had arrived. But that
record is the client's opinion. If the server has lost data, say after restoring a backup, the opinion
is wrong. Now a client is synced only when the first exchange on each connection is acknowledged.

**The server that would not die.** Some runs lost data after a crash. The simulated crash had cut the
connections but left the old server's timers running. Seconds later it tidied up, and replaced its
successor's data with its own older copy. That was a flaw in the simulator, since a killed process
runs no timers. But two live servers can do precisely this, for example during a deployment. So the
server now holds a lock on its database, and exits if it loses it.

**Deletions are invisible.** The usual way to ask "do you have everything I have?" is to compare Yjs
state vectors. They count insertions only. A client that has only deleted something looks up to date.
Syncboard always sends its deletions when connecting. This costs bytes, which the
[benchmarks](benchmarks.md#document-growth) show.

## Testing the tests

A thousand green scenarios can mean that the code is right, or that the test cannot see. So a script
plants six bugs, one at a time: acknowledging before the commit, comparing only state vectors, and so
on. The simulator must catch each. Two of them needed over 100 scenarios, which says something about
how likely they were to be found by hand.

A seventh bug was not caught, and rightly so: it removed a guard against updates that no correct
client can send. It has an ordinary test now, with a hand-made update.

## Outside the simulator

A model can be wrong about the world, so the real parts are tested as well. One test starts the server
as a process, lets two clients write, kills it with `SIGKILL` six times, and after each kill compares
PostgreSQL with what the clients had been told.

Other problems only showed up in the browser:

- Adding a task took longer with every task on the board, about 150 ms at 1,000. Profiling pointed at
  a drag subscription and a menu in every card. Removing both brought moving a task down to 32 ms.
- Colleagues' names next to their carets were part of the text, for screen readers and when copying.
  CSS draws them now.
- During a rehearsal of the Docker image, a missing script was answered with the HTML page, to be
  cached for a year. One badly timed deployment would have broken the app for some people for good.

## What it does not solve

Everybody gets the same result, but not always the one they meant. If two people split the same
paragraph offline, its second half appears twice. The [limits](limits.md) list such cases, with tests
that hold the page to the truth.

## What I would do next

Assign documents to servers, to run more than one. Then compare a hash of
the deletions before sending them, so that reconnecting to a very old document costs less.
