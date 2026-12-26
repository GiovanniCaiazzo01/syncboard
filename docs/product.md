# Product

**For** small engineering teams and open-source maintainers.

**Promise:** keep working without a network, and always know whether your work is on this device or
safe on the server.

## Release test

The first release depends on this scenario, automated in
[`collaboration.spec.ts`](../tests/e2e/collaboration.spec.ts):

1. Alice and Bob open the same workspace, and both lose their connection.
2. Alice edits a document and moves a task to Done.
3. Bob edits the same paragraph and renames the same task.
4. Alice closes the app and opens it again, still offline.
5. They reconnect at different times. Both have all changes, and one task.
6. Carol joins and sees the same.

## Not in this version

Table views, version history, roles beyond owner and member, several boards, manual ordering of tasks,
search inside documents, and more than one server process.
