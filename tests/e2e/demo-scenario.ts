import { expect, type Page } from '@playwright/test';

/** Plays the scenario on an open demo, then crashes its server. */
export async function playDemo(page: Page): Promise<void> {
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
}
