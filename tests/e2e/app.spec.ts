import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { Person, team } from './helpers.ts';

test('two offline tabs of one browser stay in step', async ({ browser }) => {
  const alice = await Person.arrive(browser, 'Alice');
  await alice.addTask('Before');
  await alice.expectStatus('synced');
  await alice.installed();
  await alice.context.setOffline(true);
  const second = new Person(alice.context, await alice.context.newPage());
  await second.page.goto(alice.page.url());
  await expect(second.task('Before')).toBeVisible();
  await alice.addTask('From the first tab');
  await expect(second.task('From the first tab')).toBeVisible();
  await second.addTask('From the second tab');
  await expect(alice.task('From the second tab')).toBeVisible();
});

test('documents never opened on this device are available offline', async ({ browser }) => {
  const [alice, bob] = await team(browser);
  await alice.createDocument('Runbook', 'Restart the worker.');
  await alice.expectStatus('synced');
  await expect(bob.page.getByRole('link', { name: 'Runbook' })).toBeVisible();
  await bob.expectStatus('synced');
  await bob.installed();
  await bob.context.setOffline(true);
  await bob.page.reload();
  await bob.openDocument('Runbook');
  await expect(bob.content).toHaveText('Restart the worker.');
});

test('a removed member keeps a copy but no access', async ({ browser }) => {
  const [alice, bob] = await team(browser);
  await alice.addTask('Secret plan');
  await expect(bob.task('Secret plan')).toBeVisible();
  await alice.page.getByRole('button', { name: 'Members and invites' }).click();
  await alice.page.getByRole('button', { name: 'Remove Bob' }).click();
  await expect(bob.page.getByRole('heading', { name: /no longer have access/ })).toBeVisible();
  const download = bob.page.waitForEvent('download');
  await bob.page.getByRole('button', { name: 'Download the copy' }).click();
  expect((await download).suggestedFilename()).toMatch(/^syncboard-.*\.json$/);
  await bob.page.reload();
  await expect(bob.page.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
});

test('the board works with the keyboard alone', async ({ browser }) => {
  const alice = await Person.arrive(browser, 'Alice');
  const { keyboard } = alice.page;
  await keyboard.press('c');
  await expect(alice.page.getByLabel('New task in Todo')).toBeFocused();
  for (const title of ['One', 'Two', 'Three']) {
    await keyboard.type(title);
    await keyboard.press('Enter');
  }
  await alice.task('Three').focus();
  await keyboard.press('ArrowDown');
  await expect(alice.task('Two')).toBeFocused();
  await keyboard.press('3');
  await expect(
    alice.column('Done').getByRole('button', { name: 'Two', exact: true }),
  ).toBeFocused();
  await expect(alice.page.getByText('Two moved to Done')).toBeAttached();
  await keyboard.press('ArrowLeft');
  await expect(alice.task('Three')).toBeFocused();
  await keyboard.press('Delete');
  await expect(alice.task('Three')).toHaveCount(0);
  await expect(alice.task('One')).toBeFocused();
  await keyboard.press('ControlOrMeta+z');
  await expect(alice.task('Three')).toBeVisible();

  await alice.task('One').focus();
  await keyboard.press('Enter');
  await expect(alice.page.getByLabel('Task title')).toBeFocused();
  await keyboard.press('Escape');
  await expect(alice.task('One')).toBeFocused();

  await keyboard.press('ControlOrMeta+k');
  await keyboard.type('two');
  await keyboard.press('Enter');
  await expect(alice.page.getByLabel('Task title')).toHaveValue('Two');
});

test('tasks can be dragged between columns', async ({ browser }) => {
  const alice = await Person.arrive(browser, 'Alice');
  await alice.addTask('Drag me');
  await alice.task('Drag me').hover();
  await alice.page.mouse.down();
  const target = (await alice.column('In progress').boundingBox())!;
  await alice.page.mouse.move(target.x + 80, target.y + 200, { steps: 8 });
  await alice.page.mouse.up();
  await expect(
    alice.column('In progress').getByRole('button', { name: 'Drag me', exact: true }),
  ).toBeVisible();
  // Dropping is not clicking.
  await expect(alice.page.getByLabel('Task title')).toHaveCount(0);
});

test('a deleted document can be restored', async ({ browser }) => {
  const alice = await Person.arrive(browser, 'Alice');
  await alice.createDocument('Draft', 'Worth keeping');
  const url = alice.page.url();
  await alice.page.getByRole('button', { name: 'Delete document' }).click();
  await expect(alice.page.getByRole('link', { name: 'Draft' })).toHaveCount(0);
  await alice.expectStatus('synced');
  await alice.page.goto(url);
  await alice.page.getByRole('button', { name: 'Restore document' }).click();
  await expect(alice.content).toHaveText('Worth keeping');
});

test('signing out warns about unsynced work and clears the device', async ({ browser }) => {
  const alice = await Person.arrive(browser, 'Alice');
  await alice.page.getByRole('button', { name: 'Search' }).click();
  await alice.page.getByRole('option', { name: 'Work offline' }).click();
  await alice.addTask('Not synced');
  await alice.expectStatus('saved_locally');
  await alice.page.getByRole('button', { name: /Account menu/ }).click();
  await alice.page.getByRole('menuitem', { name: 'Sign out' }).click();
  await alice.page.getByRole('button', { name: 'Sign out and lose them' }).click();
  await expect(alice.page.getByLabel('Your name')).toBeVisible();
  await expect
    .poll(() =>
      alice.page.evaluate(async () =>
        (await indexedDB.databases()).filter(({ name }) => name?.startsWith('syncboard-')),
      ),
    )
    .toEqual([]);
});

test('the demo survives the offline scenario and a server crash', async ({ page }) => {
  await page.goto('/demo');
  const alice = page.getByRole('region', { name: "Alice's device" });
  const bob = page.getByRole('region', { name: "Bob's device" });
  await page.getByRole('button', { name: 'Play the offline scenario' }).click();
  await expect(page.getByText('Both have the new name')).toBeVisible({ timeout: 20_000 });
  for (const device of [alice, bob]) {
    await expect(
      device.getByRole('region', { name: 'Done' }).getByText('Fix login redirect loop'),
    ).toBeVisible();
    await expect(device.getByLabel(/Session spec/)).toHaveText(
      'Sessions and refresh tokens expire after 30 minutes of inactivity.',
    );
  }

  await page.getByRole('button', { name: 'Crash the server' }).click();
  await alice.getByLabel('New task in Todo').fill('Written while down');
  await alice.getByLabel('New task in Todo').press('Enter');
  await expect(alice.getByTestId('sync-status')).toHaveText('Saved on this device');
  await expect(bob.getByText('Written while down')).toHaveCount(0);
  await page.getByRole('button', { name: 'Restart the server' }).click();
  await expect(bob.getByText('Written while down')).toBeVisible({ timeout: 25_000 });
});

test.describe('has no detectable accessibility problems', () => {
  const check = async (page: Page, where: string) => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      // Lets colors finish their transition before contrast is measured.
      await page.waitForTimeout(250);
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
        .analyze();
      expect(
        violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 160)).join(' | ')}`),
        `${where}, ${colorScheme}`,
      ).toEqual([]);
    }
  };

  test('welcome page and demo', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('region', { name: "Bob's device" })).toBeVisible();
    await check(page, 'welcome');
  });

  test('board, task panel and inspector', async ({ browser }) => {
    const alice = await Person.arrive(browser, 'Alice');
    await alice.addTask('Some task');
    await alice.addTask('Finished', 'Done');
    await alice.page.mouse.move(0, 0);
    await check(alice.page, 'board');
    await alice.task('Some task').click();
    await alice.page.getByRole('button', { name: 'Synced' }).click();
    await check(alice.page, 'task panel and inspector');
  });

  test('document and command menu', async ({ browser }) => {
    const alice = await Person.arrive(browser, 'Alice');
    await alice.createDocument('Spec', 'Some text');
    await check(alice.page, 'document');
    await alice.page.keyboard.press('ControlOrMeta+k');
    await check(alice.page, 'command menu');
  });

  test('members and workspaces', async ({ browser }) => {
    const alice = await Person.arrive(browser, 'Alice');
    await alice.page.getByRole('button', { name: 'Members and invites' }).click();
    await alice.page.getByRole('button', { name: 'Create invite link' }).click();
    await expect(alice.page.getByLabel('Invite link')).toBeVisible();
    await check(alice.page, 'members');
    await alice.page.goto('/');
    await check(alice.page, 'workspaces');
  });
});
