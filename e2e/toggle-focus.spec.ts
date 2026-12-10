import { expect, test } from '@playwright/test';
import { openWelcomePage } from './helpers';

// A switch shows its focus ring only when reached with the keyboard, not after a click.
test('a switch shows its focus ring for the Tab key, not after a click', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWelcomePage(page);
  await page.goto('/settings');
  const sw = page.getByRole('switch').first();
  const ring = () => sw.evaluate((el) => [el, ...el.querySelectorAll('*')].some((n) => getComputedStyle(n).outlineStyle === 'solid'));
  await sw.click();
  await expect(sw).toBeFocused();
  expect(await ring()).toBe(false);
  await sw.click(); // back as it was
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(sw).toBeFocused();
  await expect.poll(ring).toBe(true);
});
