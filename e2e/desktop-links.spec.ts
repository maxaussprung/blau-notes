import { expect, type Page, test } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';

// The desktop app's webview can't open a new window: every web link has to go through the Tauri
// opener plugin (src/lib/openUrl.ts). Here the plugin's global API is a stub that records the URLs.
// What the real plugin then allows is its scope: `opener:allow-default-urls` in
// src-tauri/capabilities/default.json – without it every open is rejected.
const opened = (page: Page) => () => page.evaluate(() => (window as any).__opened as string[]);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.__opened = [];
    w.__TAURI__ = { opener: { openUrl: (url: string) => (w.__opened.push(url), Promise.resolve()) } };
    // A link that still opened a browser window would be the bug.
    window.open = () => (w.__opened.push('window.open'), null);
  });
  await openWelcomePage(page);
});

test('desktop app: links in a block open through the opener plugin', async ({ page }) => {
  await addBlock(page);
  await page.keyboard.type('a [site](https://example.com/a) and www.example.org and [mail](mailto:hi@example.com)');

  // Focused block (a text field): ⌘/Ctrl+Enter with the caret at the link (here: right after the last one).
  await page.keyboard.press('ControlOrMeta+Enter');
  await expect.poll(opened(page)).toEqual(['mailto:hi@example.com']);

  // Unfocused block (formatted text): a click on a Markdown link, a bare address and a mailto link.
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'site', exact: true }).click();
  await page.getByRole('link', { name: 'www.example.org' }).click();
  await page.getByRole('link', { name: 'mail', exact: true }).click();
  await expect
    .poll(opened(page))
    .toEqual(['mailto:hi@example.com', 'https://example.com/a','https://www.example.org', 'mailto:hi@example.com']);
});

test('desktop app: a link in a table cell opens through the opener plugin', async ({ page }) => {
  await addBlock(page);
  await page.keyboard.type('/table');
  await page.keyboard.press('Enter');
  await page.keyboard.type('[cell](https://example.com/cell)');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'cell', exact: true }).click();
  await expect.poll(opened(page)).toEqual(['https://example.com/cell']);
});

test('desktop app: the feedback links open through the opener plugin', async ({ page }) => {
  await page.goto('/feedback');
  await page.getByRole('link', { name: 'View open issues…' }).click();
  await expect.poll(opened(page)).toHaveLength(1);
  expect((await opened(page)())[0]).toMatch(/^https:\/\/github\.com\/.+\/issues/);
});
