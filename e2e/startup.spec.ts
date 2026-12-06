import { expect, test } from '@playwright/test';
import { openWelcomePage } from './helpers';

test('opening the welcome space is not an edit; typing in it is', async ({ page }) => {
  const pristine = () => page.evaluate(() => (globalThis as any).__notesDev.localStore.getValue('pristine'));
  await openWelcomePage(page);
  await page.waitForTimeout(500);
  expect(await pristine()).toBe(true);
  await page.getByText('Checkboxes stay on their page').click();
  await page.keyboard.type('!');
  await expect.poll(pristine).toBe(false);
});
