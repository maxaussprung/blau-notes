import { expect, type Page, test } from '@playwright/test';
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
  await expect(page.getByRole('link', { name: 'Recipes' })).toBeVisible();
  await expect(page.getByRole('treeitem', { name: 'Recipes' })).toBeVisible();
  await expect(page.getByText('@Recipes')).toHaveCount(0);
});

/** Text colour (rgb) of the first link whose text contains `name`, and the stroke of its page mark. */
async function linkColors(page: Page, name: string) {
  const link = page.locator('[role="link"]', { hasText: name }).first();
  await expect(link).toBeVisible();
  return link.evaluate((el) => ({
    text: getComputedStyle(el).color,
    icon: getComputedStyle(el.querySelector('svg [stroke]') ?? el.querySelector('svg')!).stroke,
  }));
}

const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`;

test('page links are drawn in the colour of the space their page lives in, and follow it', async ({ page }) => {
  // Space A (the welcome page's, "My Space") is blue; a second space B is pink.
  const ids = await page.evaluate(() => {
    const store = (globalThis as any).__notesDev.store;
    const welcome = decodeURIComponent(location.pathname.split('/').pop() ?? '');
    const spaceA = String(store.getCell('pages', welcome, 'spaceId'));
    store.setCell('spaces', spaceA, 'color', 'blue');
    const now = Date.now();
    store.setRow('pages', 'e2eGarden', { spaceId: 'e2eSpaceB', parentBlockId: '', title: 'Garden', createdAt: now, updatedAt: now });
    store.setRow('spaces', 'e2eSpaceB', { rootPageId: 'e2eGarden', order: 99, color: 'pink', trashedAt: 0, createdAt: now });
    return { welcome, spaceA };
  });

  await addBlock(page);
  await page.keyboard.type('links here');
  await page.keyboard.press('Escape');
  await page.evaluate(({ welcome }) => {
    const store = (globalThis as any).__notesDev.store;
    const [id] = Object.entries(store.getTable('blocks') as Record<string, { text: string }>).find(([, b]) => b.text === 'links here')!;
    store.setCell('blocks', id, 'text', `to [Garden](page:e2eGarden), back [Home](page:${welcome}) and [the web](https://example.com)`);
  }, ids);

  // Text and page mark in the space's text colour (light theme; the values are checked in npm run test:linkcolors).
  const blueText = '#1e6cc5'; // blue's text variant: the fill #2073d2 is only 4.1:1 on the hover background
  const pinkText = '#962a67';
  await expect.poll(() => linkColors(page, 'Garden')).toEqual({ text: rgb(pinkText), icon: rgb(pinkText) });
  await expect.poll(() => linkColors(page, 'My Space')).toEqual({ text: rgb(blueText), icon: rgb(blueText) });
  // A web link keeps the normal link colour.
  await expect(page.locator('[role="link"]', { hasText: 'the web' })).toHaveCSS('color', rgb('#2073d2'));

  // B's colour changes: the link follows, no reload.
  await page.evaluate(() => (globalThis as any).__notesDev.store.setCell('spaces', 'e2eSpaceB', 'color', 'green'));
  await expect.poll(() => linkColors(page, 'Garden')).toEqual({ text: rgb('#096d31'), icon: rgb('#096d31') });
  // The page moves into space A: it takes A's colour.
  await page.evaluate(({ spaceA }) => (globalThis as any).__notesDev.store.setCell('pages', 'e2eGarden', 'spaceId', spaceA), ids);
  await expect.poll(() => linkColors(page, 'Garden')).toEqual({ text: rgb(blueText), icon: rgb(blueText) });
});
