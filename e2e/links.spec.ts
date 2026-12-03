import { expect, test } from '@playwright/test';
import { addBlock, lastBlocks, openWelcomePage } from './helpers';

test.beforeEach(async ({ page }) => {
  await openWelcomePage(page);
});

test('⌘/Ctrl+K links the selected word to a page', async ({ page }) => {
  await addBlock(page);
  await page.keyboard.type('read the guide first');
  // Select "guide": caret before " first", then six characters back.
  for (let i = 0; i < ' first'.length; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 'guide'.length; i++) await page.keyboard.press('Shift+ArrowLeft');

  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByText('LINK', { exact: true })).toBeVisible();
  const search = page.getByLabel('Search pages or paste a link');
  await expect(search).toBeFocused();
  await search.fill('Getting');
  await expect(page.getByText('Getting started').last()).toBeVisible();
  await search.press('Enter');

  await expect(search).toBeHidden();
  await expect.poll(lastBlocks(page, 1)).toEqual([expect.stringMatching(/^read the \[guide\]\(page:[\w-]+\) first$/)]);
});

test('@New name alone on a line creates a sub-page', async ({ page }) => {
  await addBlock(page);
  await page.keyboard.type('@Recipes');
  await expect(page.getByRole('button', { name: /New page “Recipes”/ })).toBeVisible();
  await page.keyboard.press('Enter');

  // The block itself became the sub-page (no "@" text left), shown on the page and in the sidebar.
  await expect(page.getByRole('link', { name: '📄 Recipes' })).toBeVisible();
  await expect(page.getByRole('treeitem', { name: 'Recipes' })).toBeVisible();
  await expect(page.getByText('@Recipes')).toHaveCount(0);
});
