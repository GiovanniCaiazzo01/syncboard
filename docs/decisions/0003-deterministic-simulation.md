# 3. Test sync by simulation

**Decision.** Client and server take their clock, randomness, network and storage as parameters. The
simulator replaces all four and runs the real code on virtual time. A seed decides every delay, crash
and edit.

Each scenario has three devices and about 60 steps: edits, lost and stalled connections, duplicated
and reordered updates, killed apps, server crashes and failing disks. Two things are checked:

- Whenever a device shows "Synced", the server's disk holds everything the device has.
- After the faults stop, all replicas and a newcomer are equal, and every change that was ever saved
  on a device is still there.

**Why.** The bugs that matter need three unlikely things in a row. Real time makes them rare and
impossible to repeat. Here a scenario takes about 60 ms, and a seed repeats it exactly.

**Can it fail?** `pnpm test:mutants` plants six bugs, one at a time, and requires the simulator to
catch each.

**Cost.** The simulator is only as honest as its model. Once, a "crashed" server kept running its
timers and overwrote its successor's data, which no killed process can do. PostgreSQL, IndexedDB and
real sockets therefore have their own tests.
