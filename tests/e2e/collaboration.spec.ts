import { expect, test } from '@playwright/test';
import { Person, team } from './helpers.ts';

/** Section 3 of the product brief, step by step. The release depends on it. */
test('independent offline work converges, for a third person too', async ({ browser }) => {
  test.setTimeout(75_000);
  const [alice, bob, invite] = await team(browser);
  await alice.addTask('Fix login bug');
  await alice.createDocument('Session spec', 'Sessions expire.');
  await bob.openDocument('Session spec');
  await expect(bob.content).toHaveText('Sessions expire.');
  await alice.expectStatus('synced');
  await alice.installed();

  await alice.goOffline();
  await bob.goOffline();

  await alice.typeAt('end', ' After 30 minutes.');
  await alice.openBoard();
  await alice.moveTask('Fix login bug', 'Done');

  await bob.typeAt('start', 'Draft: ');
  await bob.openBoard();
  await bob.renameTask('Fix login bug', 'Fix redirect loop');

  // Alice closes the app and opens it again, still without a network.
  await alice.expectStatus('saved_locally');
  const url = alice.page.url();
  await alice.page.close();
  alice.page = await alice.context.newPage();
  await alice.page.goto(url);
  await expect(
    alice.column('Done').getByRole('button', { name: 'Fix login bug', exact: true }),
  ).toBeVisible();
  await alice.expectStatus('saved_locally');

  await alice.goOnline();
  await bob.goOnline();
  const carol = await Person.arrive(browser, 'Carol', invite);

  for (const person of [alice, bob, carol]) {
    await expect(
      person.column('Done').getByRole('button', { name: 'Fix redirect loop', exact: true }),
    ).toBeVisible();
    await expect(person.page.locator('[data-task]')).toHaveCount(1);
    await person.openDocument('Session spec');
    await expect(person.content).toHaveText('Draft: Sessions expire. After 30 minutes.');
  }
});

test('shows who is here, and where they type', async ({ browser }) => {
  const [alice, bob] = await team(browser);
  await expect(alice.page.getByRole('list', { name: 'Also here' })).toContainText('Bob');
  await alice.createDocument('Notes', 'Hello');
  await bob.openDocument('Notes');
  await bob.typeAt('end', ' there');
  await expect(alice.content).toContainText('Hello there');
  await expect(alice.page.locator('.remote-caret')).toHaveAttribute('data-name', 'Bob');
  await bob.context.close();
  await expect(alice.page.getByRole('list', { name: 'Also here' })).toHaveCount(0);
  await expect(alice.page.locator('.remote-caret')).toHaveCount(0);
});

test('undo only reverts your own typing', async ({ browser }) => {
  const [alice, bob] = await team(browser);
  await alice.createDocument('Notes', 'Alice wrote this.');
  await bob.openDocument('Notes');
  await expect(bob.content).toHaveText('Alice wrote this.');
  await bob.typeAt('end', ' Bob added this.');
  await expect(alice.content).toHaveText('Alice wrote this. Bob added this.');
  await alice.page.keyboard.press('ControlOrMeta+z');
  await expect(alice.content).toHaveText('Bob added this.');
  await expect(bob.content).toHaveText('Bob added this.');
});
