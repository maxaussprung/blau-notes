import { expect, test, type Page } from '@playwright/test';
import { openWelcomePage } from './helpers';

/**
 * Organising pages in the sidebar tree: drag a page onto another (it becomes a sub-page), between rows (it moves
 * there), never into its own sub-pages; one undo step. Desktop: mouse drag; phone: long-press in the drawer, then drag.
 */

/** Sub-pages `titles` at the end of the space's root page, written to the store like the app does. */
async function addPages(page: Page, titles: string[]) {
  await page.evaluate((titles) => {
    const s = (globalThis as any).__notesDev.store;
    const space = s.getRowIds('spaces')[0];
    const root = s.getCell('spaces', space, 'rootPageId');
    let order = 1000;
    for (const title of titles) {
      const id = title.toLowerCase();
      s.transaction(() => {
        s.setRow('blocks', `b-${id}`, {
          pageId: root, type: 'page', text: '', checked: false, indent: 0, childPageId: `p-${id}`, image: '', imageWidth: 1,
          imageAspect: 1.5, trashedAt: 0, createdAt: 1, updatedAt: 1, order: order++,
        });
        s.setRow('pages', `p-${id}`, { spaceId: space, parentBlockId: `b-${id}`, title, createdAt: 1, updatedAt: 1 });
      });
    }
  }, titles);
}

/** Title of a page's parent, read from the store (the owner block's page). */
function parentTitle(page: Page, title: string): Promise<string> {
  return page.evaluate((id) => {
    const s = (globalThis as any).__notesDev.store;
    const parent = s.getCell('blocks', s.getCell('pages', id, 'parentBlockId'), 'pageId');
    return String(s.getCell('pages', parent, 'title'));
  }, `p-${title.toLowerCase()}`);
}

/** The visible tree, one "level title" string per row. */
function treeRows(page: Page): Promise<string[]> {
  return page.locator('[role="treeitem"]').evaluateAll((rows) => rows.map((r) => `${r.getAttribute('aria-level')} ${r.textContent}`));
}

/** Whether the store's tree needs no repair (the app exposes no model in dev; check the owner links directly). */
function treeConsistent(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const s = (globalThis as any).__notesDev.store;
    return s.getRowIds('pages').every((p: string) => {
      const owner = s.getCell('pages', p, 'parentBlockId');
      return !owner || s.getCell('blocks', owner, 'childPageId') === p;
    });
  });
}

const row = (page: Page, title: string) => page.locator('[role="treeitem"]', { hasText: new RegExp(`^${title}$`) });

/** Mouse drag from the middle of one row to `f` (0 top … 1 bottom) of another, `dx` from the row's left edge. */
async function mouseDrag(page: Page, from: string, to: string, f: number, dx = 120, release = true) {
  const a = (await row(page, from).boundingBox())!;
  const b = (await row(page, to).boundingBox())!;
  await page.mouse.move(a.x + 80, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + dx, b.y + b.height * f, { steps: 12 });
  await page.waitForTimeout(100);
  await page.mouse.move(b.x + dx, b.y + b.height * f + 0.5);
  if (release) await page.mouse.up();
}

test('desktop: drag a page onto another, back out between rows, never into its own sub-page; undo', async ({ page }) => {
  await openWelcomePage(page);
  await addPages(page, ['Alpha', 'Beta', 'Gamma']);
  await expect(row(page, 'Gamma')).toBeVisible();
  const url = page.url();

  // Onto Beta: Alpha becomes its sub-page, and Beta unfolds to show it.
  await mouseDrag(page, 'Alpha', 'Beta', 0.5);
  await expect.poll(() => parentTitle(page, 'Alpha')).toBe('Beta');
  await expect.poll(() => treeRows(page)).toEqual(['1 My Space', '2 Getting started', '2 Beta', '3 Alpha', '2 Gamma']);
  expect(page.url()).toBe(url); // the drag didn't open a page

  // Into its own sub-page: nothing is highlighted, nothing changes.
  await mouseDrag(page, 'Beta', 'Alpha', 0.5);
  await expect.poll(() => parentTitle(page, 'Beta')).toBe('My Space');
  await expect.poll(() => parentTitle(page, 'Alpha')).toBe('Beta');

  // Between Beta's last sub-page and Gamma, pointer at the top level: Alpha moves out, right before Gamma.
  await mouseDrag(page, 'Alpha', 'Gamma', 0.1, 20);
  await expect.poll(() => treeRows(page)).toEqual(['1 My Space', '2 Getting started', '2 Beta', '2 Alpha', '2 Gamma']);
  expect(await parentTitle(page, 'Alpha')).toBe('My Space');
  expect(await treeConsistent(page)).toBe(true);

  // One undo step per move: back under Beta.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => parentTitle(page, 'Alpha')).toBe('Beta');

  // Esc cancels a drag; a plain click still opens the page.
  await mouseDrag(page, 'Gamma', 'Beta', 0.5, 120, false);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await parentTitle(page, 'Gamma')).toBe('My Space');
  await page.waitForTimeout(500); // the click that ends a drag never opens the page; a later one does
  await row(page, 'Gamma').click();
  await expect(page).toHaveURL(/\/page\/p-gamma$/);
});

test('keyboard: ⌘/Ctrl+Shift+arrows move the focused page', async ({ page }) => {
  await openWelcomePage(page);
  await addPages(page, ['Alpha', 'Beta']);
  await row(page, 'Beta').focus();
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight'); // into the previous sibling (Alpha)
  await expect.poll(() => parentTitle(page, 'Beta')).toBe('Alpha');
  await expect(row(page, 'Beta')).toBeFocused();
  await page.keyboard.press('Alt+Shift+ArrowLeft'); // out again, right after Alpha
  await expect.poll(() => parentTitle(page, 'Beta')).toBe('My Space');
  await expect(row(page, 'Beta')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+Shift+ArrowUp'); // before Alpha
  await expect.poll(() => treeRows(page)).toEqual(['1 My Space', '2 Getting started', '2 Beta', '2 Alpha']);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('long-press a page in the drawer and drag it onto another', async ({ page }) => {
    await openWelcomePage(page);
    await addPages(page, ['Alpha', 'Beta']);
    await page.getByLabel('Open sidebar').click();
    await expect(row(page, 'Beta')).toBeVisible();
    const a = (await row(page, 'Alpha').boundingBox())!;
    const b = (await row(page, 'Beta').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, x: number, y: number) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] } as any);

    // A quick swipe is not a drag.
    await touch('touchStart', a.x + 80, a.y + a.height / 2);
    await touch('touchMove', a.x + 80, a.y + a.height / 2 + 40);
    await touch('touchEnd', 0, 0);
    expect(await parentTitle(page, 'Alpha')).toBe('My Space');

    // Long-press, then drag onto Beta.
    await touch('touchStart', a.x + 80, a.y + a.height / 2);
    await page.waitForTimeout(700);
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', a.x + 80, a.y + a.height / 2 + ((b.y - a.y) * i) / 10);
      await page.waitForTimeout(16);
    }
    await touch('touchEnd', 0, 0);
    await expect.poll(() => parentTitle(page, 'Alpha')).toBe('Beta');
    // The drawer stayed open and nothing was opened.
    await expect(row(page, 'Alpha')).toBeVisible();
    await expect(page).toHaveURL(/\/page\/(?!p-)/);
  });
});
