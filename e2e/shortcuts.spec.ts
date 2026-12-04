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

test('one row per outcome: searching "bold" shows a single row with the key and the Markdown', async ({ page }) => {
  await openWelcomePage(page);
  await page.keyboard.press('ControlOrMeta+/');
  await page.getByLabel('Search shortcuts').fill('bold');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts & Markdown' });
  await expect(dialog.getByText('Bold', { exact: true })).toHaveCount(1);
  // The dialog's title and one group: Inline formatting.
  await expect(dialog.getByRole('heading')).toHaveText(['Keyboard shortcuts & Markdown', 'Inline formatting']);
  await expect(dialog.getByLabel(/^(⌘ B|Ctrl \+ B)$/)).toBeVisible();
  await expect(dialog.getByLabel('**bold**', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('__bold__', { exact: true })).toBeVisible();
});
