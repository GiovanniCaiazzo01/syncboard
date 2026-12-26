import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { playDemo } from './demo-scenario.ts';

test('the static demo works in a subfolder without a server', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
  page.on('request', (r) => {
    if (!r.url().includes('/syncboard/')) problems.push(`outside the folder: ${r.url()}`);
  });
  await page.goto('./');
  await playDemo(page);
  expect(problems).toEqual([]);
});

test('the static demo has no detectable accessibility problems', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto('./');
    await expect(page.getByRole('region', { name: "Bob's device" })).toBeVisible();
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((violation) => violation.id)).toEqual([]);
  }
});
