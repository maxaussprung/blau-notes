import { expect, test } from '@playwright/test';
import { addBlock, lastBlocks, openWelcomePage } from './helpers';

// The edit toolbar a phone shows over the keyboard (narrow windows show it too).
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWelcomePage(page);
});

test('phone toolbar: no ↵ button in text (Return makes the next block); in code it adds the block below', async ({ page }) => {
  await addBlock(page);
  await page.keyboard.type('hello');
  await expect(page.getByLabel('Indent', { exact: true })).toBeVisible();
  await expect(page.getByLabel('New block below', { exact: true })).toHaveCount(0);

  await page.keyboard.press('Enter');
  await page.keyboard.type('```');
  await page.getByLabel('New block below', { exact: true }).click();
  await page.keyboard.type('after the code');
  await expect.poll(lastBlocks(page, 3)).toEqual(['hello', '', 'after the code']);
});

test('phone toolbar: the link button opens the link menu and links the text at the caret', async ({ page }) => {
  await addBlock(page);
  await page.keyboard.type('see ');
  await page.getByLabel('Link', { exact: true }).click();
  const search = page.getByLabel('Search pages or paste a link');
  await expect(search).toBeFocused();
  await search.fill('Getting');
  await page.getByRole('button', { name: /Getting started/ }).click();
  await expect(search).toBeHidden();
  await expect.poll(async () => (await lastBlocks(page, 1)())[0]).toMatch(/^see \[Getting started\]\(page:[^)]+\)$/);
});
