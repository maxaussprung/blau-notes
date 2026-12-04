import { expect, test, type Page } from '@playwright/test';
import { openWelcomePage } from './helpers';

/**
 * Dragging blocks in the editor onto a page: the middle of a sub-page block moves the dragged blocks into that page
 * (a dragged sub-page becomes its sub-page); its upper / lower edge still just reorders. On a wide screen a page
 * row in the sidebar tree takes the drop too. One undo step, a toast says where it went.
 */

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

/** Ids of the live blocks of a page, in order. */
function blockIds(page: Page, pageId: string): Promise<string[]> {
  return page.evaluate((pageId) => {
    const s = (globalThis as any).__notesDev.store;
    return (s.getRowIds('blocks') as string[])
      .filter((b) => s.getCell('blocks', b, 'pageId') === pageId && !s.getCell('blocks', b, 'trashedAt'))
      .sort((a, b) => s.getCell('blocks', a, 'order') - s.getCell('blocks', b, 'order') || (a < b ? -1 : 1));
  }, pageId);
}

const rootId = (page: Page) =>
  page.evaluate(() => {
    const s = (globalThis as any).__notesDev.store;
    return String(s.getCell('spaces', s.getRowIds('spaces')[0], 'rootPageId'));
  });

/** The box of the editor row showing `text` (not the sidebar's). */
async function editorRow(page: Page, text: string) {
  const box = await page.evaluate((text) => {
    const els = [...document.querySelectorAll('div')].filter(
      (el) => el.textContent === text && !el.closest('[role="navigation"]') && el.getBoundingClientRect().height > 0,
    );
    const r = els[els.length - 1]?.getBoundingClientRect(); // the innermost match
    return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  }, text);
  expect(box).not.toBeNull();
  return box!;
}

/** Drag the block showing `from` by its handle to `f` (0 top … 1 bottom) of the row showing `to`. */
async function dragBlock(page: Page, from: string, to: string, f: number) {
  const a = await editorRow(page, from);
  await page.mouse.move(a.x + 10, a.y + a.height / 2); // hover: the handle shows
  const handle = await page.evaluate((y) => {
    const hs = [...document.querySelectorAll('[aria-label="Drag to move block"]')].map((h) => h.getBoundingClientRect());
    const best = hs.sort((p, q) => Math.abs(p.y + p.height / 2 - y) - Math.abs(q.y + q.height / 2 - y))[0];
    return { x: best.x + best.width / 2, y: best.y + best.height / 2 };
  }, a.y + Math.min(12, a.height / 2));
  const b = await editorRow(page, to);
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(handle.x, b.y + b.height * f, { steps: 12 });
  await page.waitForTimeout(100);
  await page.mouse.move(handle.x + 1, b.y + b.height * f);
  await page.mouse.up();
}

test('drag a sub-page block onto another: it becomes its sub-page; the edges still reorder; undo', async ({ page }) => {
  await openWelcomePage(page);
  await addPages(page, ['Alpha', 'Beta', 'Gamma']);
  const root = await rootId(page);
  await expect.poll(async () => (await blockIds(page, root)).slice(-3)).toEqual(['b-alpha', 'b-beta', 'b-gamma']);
  const others = (await blockIds(page, root)).slice(0, -3);

  // Onto Beta's page block: Alpha's block moves into Beta, the rest keeps its order.
  await dragBlock(page, 'Alpha', 'Beta', 0.5);
  await expect.poll(() => blockIds(page, 'p-beta')).toEqual(['b-alpha']);
  expect(await blockIds(page, root)).toEqual([...others, 'b-beta', 'b-gamma']);
  await expect(page.getByText('Moved 1 block to “Beta”.')).toBeVisible();

  // Undo puts it back.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => blockIds(page, root)).toEqual([...others, 'b-alpha', 'b-beta', 'b-gamma']);

  // The lower edge of Gamma: just reorder (Alpha after Gamma).
  await dragBlock(page, 'Alpha', 'Gamma', 0.95);
  await expect.poll(async () => (await blockIds(page, root)).slice(-3)).toEqual(['b-beta', 'b-gamma', 'b-alpha']);
  expect(await blockIds(page, 'p-gamma')).toEqual([]);

  // A text block onto a page block: moved into it, like Move to….
  await dragBlock(page, 'Checkboxes stay on their page', 'Beta', 0.5);
  await expect.poll(async () => (await blockIds(page, 'p-beta')).length).toBe(1);
  await expect(page.getByText('Moved 1 block to “Beta”.')).toBeVisible();
});

test('wide layout: drop a block onto a page in the sidebar tree', async ({ page }) => {
  await openWelcomePage(page);
  await addPages(page, ['Alpha', 'Beta']);
  const root = await rootId(page);
  await expect.poll(async () => (await blockIds(page, root)).slice(-2)).toEqual(['b-alpha', 'b-beta']);
  const a = await editorRow(page, 'Alpha');
  await page.mouse.move(a.x + 10, a.y + a.height / 2);
  const handle = (await page.getByLabel('Drag to move block').evaluateAll((hs, y) => {
    const rs = hs.map((h) => h.getBoundingClientRect());
    const best = rs.sort((p, q) => Math.abs(p.y + p.height / 2 - y) - Math.abs(q.y + q.height / 2 - y))[0];
    return { x: best.x + best.width / 2, y: best.y + best.height / 2 };
  }, a.y + a.height / 2))!;
  const target = (await page.locator('[role="treeitem"]', { hasText: /^Beta$/ }).boundingBox())!;
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  await page.mouse.move(target.x + 80, target.y + target.height / 2, { steps: 15 });
  await page.waitForTimeout(100);
  await page.mouse.move(target.x + 81, target.y + target.height / 2);
  await page.mouse.up();
  await expect.poll(() => blockIds(page, 'p-beta')).toEqual(['b-alpha']);
  await expect(page.getByText('Moved 1 block to “Beta”.')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await blockIds(page, root)).slice(-2)).toEqual(['b-alpha', 'b-beta']);
});
