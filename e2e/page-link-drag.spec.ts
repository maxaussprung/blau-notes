import { expect, test, type Page } from '@playwright/test';
import { openWelcomePage } from './helpers';

/**
 * Wide screens: a page dragged out of the sidebar tree and dropped on the open page is not moved – a text block
 * with a link to it is inserted at the line between blocks. Esc cancels; one undo step; back over the tree it
 * still moves the page as usual.
 */

test.use({ viewport: { width: 1280, height: 800 } });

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

/** Texts of the live blocks of the open page, in order. */
function texts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const s = (globalThis as any).__notesDev.store;
    const pageId = decodeURIComponent(location.pathname.split('/').pop() ?? '');
    return (s.getRowIds('blocks') as string[])
      .filter((b) => s.getCell('blocks', b, 'pageId') === pageId && !s.getCell('blocks', b, 'trashedAt'))
      .sort((a, b) => s.getCell('blocks', a, 'order') - s.getCell('blocks', b, 'order') || (a < b ? -1 : 1))
      .map((b) => String(s.getCell('blocks', b, 'text')));
  });
}

/** Title of a page's parent page. */
function parentTitle(page: Page, title: string): Promise<string> {
  return page.evaluate((id) => {
    const s = (globalThis as any).__notesDev.store;
    const parent = s.getCell('blocks', s.getCell('pages', id, 'parentBlockId'), 'pageId');
    return String(s.getCell('pages', parent, 'title'));
  }, `p-${title.toLowerCase()}`);
}

const row = (page: Page, title: string) => page.locator('[role="treeitem"]', { hasText: new RegExp(`^${title}$`) });

/** The box of the editor row showing `text` (not the sidebar's). */
async function editorRow(page: Page, text: string) {
  const box = await page.evaluate((text) => {
    const els = [...document.querySelectorAll('div')].filter(
      (el) => el.textContent === text && !el.closest('[role="navigation"]') && el.getBoundingClientRect().height > 0,
    );
    const r = els[els.length - 1]?.getBoundingClientRect();
    return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
  }, text);
  expect(box).not.toBeNull();
  return box!;
}

/** Press a sidebar row and carry it to window point (x, y); the button stays down. */
async function carry(page: Page, from: string, x: number, y: number) {
  const a = (await row(page, from).boundingBox())!;
  await page.mouse.move(a.x + 80, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 16 });
  await page.waitForTimeout(100);
  await page.mouse.move(x, y + 0.5);
}

const LINK = '[Alpha](page:p-alpha)';

test('drag a page from the sidebar into the open page: a link is inserted, the page stays; undo', async ({ page }) => {
  await openWelcomePage(page);
  await addPages(page, ['Alpha', 'Beta']);
  await expect(row(page, 'Alpha')).toBeVisible();
  const before = await texts(page);
  const url = page.url();

  // Between "Welcome" and the next block: the line and the hint show what the drop does.
  const w = await editorRow(page, 'Welcome 👋');
  await carry(page, 'Alpha', w.x + 120, w.y + w.height * 0.9);
  const hint = page.getByTestId('link-drop-hint');
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('Link to Alpha here');
  await expect(hint).toContainText('isn’t moved');
  await page.screenshot({ path: 'test-results/drag-link-during.png' });
  await page.mouse.up();

  await expect.poll(() => texts(page)).toEqual([before[0], LINK, ...before.slice(1)]);
  await expect(hint).toHaveCount(0);
  expect(await parentTitle(page, 'Alpha')).toBe('My Space'); // not moved
  expect(page.url()).toBe(url); // nothing was opened
  // Drawn as a page link in the editor.
  await expect(page.locator('[role="link"]', { hasText: 'Alpha' }).first()).toBeVisible();
  await expect(page.getByText('Linked “Alpha”. The page stays where it is.')).toBeVisible();
  await page.screenshot({ path: 'test-results/drag-link-after.png' });

  // One undo step takes the link away again.
  await page.mouse.click(5, 790); // focus off any field
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => texts(page)).toEqual(before);
});

test('at the end of the page, onto its own page, Esc cancels, back over the tree moves as usual', async ({ page }) => {
  await openWelcomePage(page);
  await addPages(page, ['Alpha', 'Beta']);
  await expect(row(page, 'Beta')).toBeVisible();
  const before = await texts(page);

  // Esc while over the page: nothing happens.
  const w = await editorRow(page, 'Welcome 👋');
  await carry(page, 'Alpha', w.x + 120, w.y + w.height * 0.9);
  await expect(page.getByTestId('link-drop-hint')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('link-drop-hint')).toHaveCount(0);
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(await texts(page)).toEqual(before);
  expect(await parentTitle(page, 'Alpha')).toBe('My Space');

  // Over the page, then back onto Beta in the tree: the page moves into Beta, no link.
  const b = (await row(page, 'Beta').boundingBox())!;
  await carry(page, 'Alpha', w.x + 120, w.y + w.height * 0.9);
  await expect(page.getByTestId('link-drop-hint')).toBeVisible();
  await page.mouse.move(b.x + 120, b.y + b.height / 2, { steps: 16 });
  await page.mouse.move(b.x + 120, b.y + b.height / 2 + 0.5);
  await expect(page.getByTestId('link-drop-hint')).toHaveCount(0);
  await page.mouse.up();
  await expect.poll(() => parentTitle(page, 'Alpha')).toBe('Beta');
  expect(await texts(page)).toEqual(before.slice(0, -2).concat(before.slice(-1))); // only Alpha's page block left

  // The space's root page doesn't drag at all.
  let add = (await page.getByLabel('Add a block').boundingBox())!;
  await carry(page, 'My Space', add.x + 120, add.y + 20);
  await expect(page.getByTestId('link-drop-hint')).toHaveCount(0);
  await page.mouse.up();

  // A page dropped onto itself, open in the editor, below its last block: a link to itself at the end (harmless).
  await row(page, 'Beta').click();
  await expect(page).toHaveURL(/p-beta/);
  add = (await page.getByLabel('Add a block').boundingBox())!;
  await carry(page, 'Beta', add.x + 120, add.y + 20);
  await expect(page.getByTestId('link-drop-hint')).toContainText('Link to Beta here');
  await page.mouse.up();
  await expect.poll(async () => (await texts(page)).slice(-1)).toEqual(['[Beta](page:p-beta)']);
  expect(await parentTitle(page, 'Beta')).toBe('My Space');
});
