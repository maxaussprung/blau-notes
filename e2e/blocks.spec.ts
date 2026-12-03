import { expect, test } from '@playwright/test';
import { addBlock, blockTexts, lastBlocks, openWelcomePage } from './helpers';

test.beforeEach(async ({ page }) => {
  await openWelcomePage(page);
});

test('Shift+Enter keeps one block; Enter splits at the caret; ⌘/Ctrl+Z undoes', async ({ page }) => {
  const before = (await blockTexts(page)).length;
  await addBlock(page);
  const field = page.getByPlaceholder("Type '/' for commands");

  // Shift+Enter: a line break inside the block.
  await page.keyboard.type('first');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('second');
  await expect(field).toHaveValue('first\nsecond');
  await expect.poll(() => blockTexts(page)).toHaveLength(before + 1);
  await expect.poll(lastBlocks(page, 1)).toEqual(['first\nsecond']);

  // Deleting and typing after the line break doesn't split either.
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await page.keyboard.type('ae');
  await expect.poll(lastBlocks(page, 1)).toEqual(['first\nsecoae']);
  await expect.poll(() => blockTexts(page)).toHaveLength(before + 1);

  // Plain Enter splits at the caret, keeping the soft break in the first part.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect.poll(lastBlocks(page, 2)).toEqual(['first\nseco', 'ae']);

  // Undo the split.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(lastBlocks(page, 1)).toEqual(['first\nsecoae']);
  await expect.poll(() => blockTexts(page)).toHaveLength(before + 1);
});

test('the first edit after a reload can be undone', async ({ page }) => {
  await page.reload();
  await expect(page.getByText('Welcome 👋')).toBeVisible();
  const original = await blockTexts(page);

  await page.getByText('Checkboxes stay on their page').click();
  await page.keyboard.type(' always');
  await expect.poll(() => blockTexts(page)).toContain('Checkboxes stay on their page always');

  // Undo goes word by word: "always", then the space – the very first change since the reload.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => blockTexts(page)).toContain('Checkboxes stay on their page ');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => blockTexts(page)).toEqual(original);
});
