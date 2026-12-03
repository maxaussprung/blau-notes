import { expect, test } from '@playwright/test';
import { openWelcomePage } from './helpers';

test('⌘/Ctrl+/ opens the keyboard shortcuts dialog, Esc closes it', async ({ page }) => {
  await openWelcomePage(page);
  const title = page.getByRole('heading', { name: 'Keyboard shortcuts & Markdown' });

  await page.keyboard.press('ControlOrMeta+/');
  await expect(title).toBeVisible();
  await expect(page.getByLabel('Search shortcuts')).toBeFocused();

  // RN Web's Modal only listens for Esc once its fade-in has finished: retry until then.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(title).toBeHidden({ timeout: 500 });
  }).toPass();
  await expect(page.getByText('Welcome 👋')).toBeVisible();
});
