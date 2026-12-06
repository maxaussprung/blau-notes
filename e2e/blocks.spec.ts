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

test('⌘/Ctrl+Shift+↓/↑ moves a block past a whole group, never between a block and its children', async ({ page }) => {
  const todo = 'Checkboxes stay on their page';
  const parent = 'Press Tab / Shift+Tab (or the toolbar on mobile) to indent';
  const child = 'Like this';
  const around = async () => {
    const texts = await blockTexts(page);
    const i = texts.indexOf(parent);
    return texts.slice(i - 1, i + 2);
  };
  expect(await around()).toEqual([todo, parent, child]);
  await page.getByText(todo).click();
  await page.keyboard.press('ControlOrMeta+Shift+ArrowDown');
  await expect.poll(() => blockTexts(page).then((t) => t.slice(t.indexOf(parent), t.indexOf(parent) + 3))).toEqual([parent, child, todo]);
  await page.keyboard.press('ControlOrMeta+Shift+ArrowUp');
  await expect.poll(around).toEqual([todo, parent, child]);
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

test('Enter at the start of a dated to-do keeps the date with the text; ⌘/Ctrl+Z undoes it in one step', async ({ page }) => {
  /** [text, due] of the to-dos on the open page, in order (from the store). */
  const todos = () =>
    page.evaluate(() => {
      const pageId = decodeURIComponent(location.pathname.split('/').pop() ?? '');
      const store = (globalThis as any).__notesDev.store;
      const rows = Object.values(store.getTable('blocks')) as { pageId: string; trashedAt: number; order: number; type: string; text: string; due?: string }[];
      return rows
        .filter((b) => b.pageId === pageId && !b.trashedAt && b.type === 'task')
        .sort((a, b) => a.order - b.order)
        .map((b) => [b.text, b.due ?? '']);
    });
  // The welcome page's to-do is due today.
  const [[text, due]] = await todos();
  expect(due).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await page.getByText('Try a to-do').click();
  const field = page.locator('textarea:focus');
  await expect(field).toHaveValue(text);
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await page.keyboard.press('Enter');
  // The new empty to-do above has no date; the text keeps its date (and the caret, at its start).
  await expect.poll(todos).toEqual([['', ''], [text, due]]);
  await expect(page.locator('textarea:focus')).toHaveValue(text);
  await page.keyboard.type('x');
  await expect.poll(todos).toEqual([['', ''], ['x' + text, due]]);

  // Undo: the typed letter, then the split – one step.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(todos).toEqual([['', ''], [text, due]]);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(todos).toEqual([[text, due]]);

  // Enter at the end: the date stays where it is, the new to-do has none.
  await page.locator('textarea:focus').evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  await page.keyboard.press('Enter');
  await expect.poll(todos).toEqual([[text, due], ['', '']]);
});

test('⌘/Ctrl-click while editing selects only the clicked block; Shift-click selects the range from the edited one', async ({ page }) => {
  // Edit a block further down, then ⌘/Ctrl-click the first block: only that one is selected.
  await page.getByText('Checkboxes stay on their page').click();
  await expect(page.locator('textarea:focus')).toHaveValue('Checkboxes stay on their page');
  await page.getByText('Welcome 👋').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible();

  // A second ⌘/Ctrl-click adds a block.
  await page.getByText('Checkboxes stay on their page').click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();

  // Shift-click from an edited block still selects the whole range between the two.
  await page.keyboard.press('Escape');
  await page.getByText('Checkboxes stay on their page').click();
  await expect(page.locator('textarea:focus')).toHaveValue('Checkboxes stay on their page');
  await page.getByText('Try a to-do').click({ modifiers: ['Shift'] });
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
});
