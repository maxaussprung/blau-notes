import { expect, test, type Page } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';

test.beforeEach(async ({ page }) => {
  await openWelcomePage(page);
});

/** [type, text, checked, due] of the live blocks on the open page, in order (from the store). */
const blocks = (page: Page) =>
  page.evaluate(() => {
    const pageId = decodeURIComponent(location.pathname.split('/').pop() ?? '');
    const store = (globalThis as any).__notesDev.store;
    const rows = Object.values(store.getTable('blocks')) as { pageId: string; trashedAt: number; order: number; type: string; text: string; checked?: boolean; due?: string }[];
    return rows
      .filter((b) => b.pageId === pageId && !b.trashedAt)
      .sort((a, b) => a.order - b.order)
      .map((b) => [b.type, b.text, !!b.checked, b.due ?? '']);
  });

/** Paste into the focused block field, as the browser would. */
const paste = (page: Page, data: Record<string, string>) =>
  page.locator('textarea:focus').evaluate((el, data) => {
    const dt = new DataTransfer();
    for (const [k, v] of Object.entries(data)) dt.setData(k, v);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, data);

const openTodos = async (page: Page) => {
  await page.getByText('To-dos', { exact: true }).first().click();
  await expect(page).toHaveURL(/\/todos$/);
};

test('a pasted Markdown checkbox with "(due …)" stays a checkbox with its full text, not a to-do', async ({ page }) => {
  await addBlock(page);
  await paste(page, { 'text/plain': '- [ ] Buy milk (due 2026-12-08)' });
  await expect.poll(async () => (await blocks(page)).slice(-1)).toEqual([['todo', 'Buy milk (due 2026-12-08)', false, '']]);
  expect((await blocks(page)).filter((b) => b[0] === 'task' && String(b[1]).includes('Buy milk'))).toEqual([]);

  await openTodos(page);
  await expect(page.getByText(/^Try a to-do/).first()).toBeVisible();
  await expect(page.getByText(/Buy milk/)).toHaveCount(0);
});

test('copying a to-do and pasting it inside the app keeps it a to-do with its due date', async ({ page }) => {
  const [, text, , due] = (await blocks(page)).find((b) => b[0] === 'task')!;
  expect(due).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  await page.getByText(/^Try a to-do/).first().click();
  await page.keyboard.press('Escape'); // selects the block
  await expect(page.getByText('1 selected', { exact: true })).toBeVisible();
  const copied = await page.evaluate(() => {
    const dt = new DataTransfer();
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
    return Object.fromEntries(dt.types.map((t) => [t, dt.getData(t)]));
  });
  // Other apps still get the to-do as Markdown with its due date.
  expect(copied['text/plain']).toBe(`- [ ] ${text} (due ${due})`);

  await page.keyboard.press('Escape');
  await addBlock(page);
  await paste(page, copied);
  await expect.poll(async () => (await blocks(page)).filter((b) => b[0] === 'task')).toEqual([
    ['task', text, false, due],
    ['task', text, false, due],
  ]);
});
