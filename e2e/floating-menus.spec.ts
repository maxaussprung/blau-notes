import { expect, type Locator, type Page, test } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';

// Dropdowns under a block float over the page (src/editor/Floating.tsx): the blocks below never move, the menu is
// drawn over the "Add a block" area too, and it opens upwards when there is no room below.

test.beforeEach(async ({ page }) => {
  await openWelcomePage(page);
});

const rect = async (l: Locator) => {
  const b = await l.boundingBox();
  expect(b).not.toBeNull();
  return b!;
};

/** The open floating menu (its box with border and rows). */
const floating = (page: Page) => page.locator('[data-floatmenu="up"] [data-menubox], [data-floatmenu="down"] [data-menubox]');
const direction = (page: Page) => page.locator('[data-floatmenu="up"], [data-floatmenu="down"]').getAttribute('data-floatmenu');

/** Every row of the menu is the topmost element at its centre (nothing covers it) and lies inside the window. */
async function expectFullyClickable(page: Page, menu: Locator) {
  const result = await menu.evaluate((box) => {
    const rows = [...box.querySelectorAll('[role="button"], [role="menuitem"]')] as HTMLElement[];
    return rows.map((row) => {
      row.scrollIntoView({ block: 'nearest' }); // rows past a capped menu's height: scrolled to inside it
      const r = row.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { inside: !!hit && row.contains(hit), onScreen: r.top >= 0 && r.bottom <= window.innerHeight };
    });
  });
  expect(result.length).toBeGreaterThan(0);
  for (const r of result) expect(r).toMatchObject({ inside: true, onScreen: true });
}

/** A text block "a" with "Below" under it, at the end of the page; then "a" is emptied and edited. */
async function emptyBlockAboveBelow(page: Page) {
  await addBlock(page);
  await page.keyboard.type('a');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Below');
  await page.getByText('a', { exact: true }).click();
  await page.keyboard.press('Backspace');
  await expect(page.locator('textarea:focus')).toHaveValue('');
}

/** Scroll the page as far down as it goes. */
async function scrollPageToEnd(page: Page) {
  await page.evaluate(() => {
    let s = document.activeElement?.parentElement ?? null;
    while (s && !(s.scrollHeight > s.clientHeight && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
    if (s) s.scrollTop = s.scrollHeight;
  });
}

test('the / menu floats: the block below stays put; it is fully clickable', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 1400 });
  await emptyBlockAboveBelow(page);
  const below = page.getByText('Below', { exact: true });
  const before = await rect(below);
  const field = page.locator('textarea:focus');
  const fieldBefore = await rect(field);

  await page.keyboard.type('/');
  const menu = floating(page);
  await expect(menu).toBeVisible();
  await expect(menu.getByText('Heading 1')).toBeVisible();
  expect(await rect(below)).toEqual(before);
  // Under the block being typed in, over the block below – never over the line itself.
  expect(await direction(page)).toBe('down');
  const m = await rect(menu);
  expect(m.y).toBeGreaterThanOrEqual(fieldBefore.y + fieldBefore.height);
  expect(m.y).toBeLessThan(before.y + before.height);
  await expectFullyClickable(page, menu);

  // A click picks (the field keeps the focus); closing doesn't move anything either.
  await menu.getByText('Quote', { exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.locator('textarea:focus')).toHaveCount(1);
  expect(await rect(below)).toEqual(before);
});

test('the / menu on the last block is drawn over the "Add a block" area and stays clickable', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 1400 });
  await addBlock(page);
  await page.keyboard.type('/');
  const menu = floating(page);
  await expect(menu).toBeVisible();
  expect(await direction(page)).toBe('down');
  await expectFullyClickable(page, menu);
  await menu.getByText('Checkbox', { exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('checkbox').last()).toBeVisible();
});

test('near the bottom of the window the / menu opens upwards, within the window, keys still work', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 520 });
  await addBlock(page);
  await scrollPageToEnd(page);
  const field = page.locator('textarea:focus');
  await page.keyboard.type('/');
  const menu = floating(page);
  await expect(menu).toBeVisible();
  expect(await direction(page)).toBe('up');
  const m = await rect(menu);
  const f = await rect(field);
  expect(m.y + m.height).toBeLessThanOrEqual(f.y + 0.5); // above the line being typed
  expect(m.y).toBeGreaterThanOrEqual(0);
  // Too tall for the room: it scrolls inside; ↓ keeps the highlighted row in sight; Enter picks it.
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowDown'); // → Table
  await expect(menu.getByText('Table', { exact: true })).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
});

test('the code language menu floats: the block below stays put; right under its label, or above it at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 1400 });
  await addBlock(page);
  await page.keyboard.type('```');
  await page.keyboard.type('let x = 1');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.type('Below');
  const below = page.getByText('Below', { exact: true });
  await page.getByText('let x = 1').click();
  const before = await rect(below);
  const label = page.getByRole('button', { name: 'Language: Plain text' });
  const labelBox = await rect(label);

  await label.click();
  const menu = page.getByRole('menu', { name: 'Language' });
  await expect(menu).toBeVisible();
  expect(await rect(below)).toEqual(before);
  expect(await direction(page)).toBe('down');
  // It hangs from the label (over the code), not from the bottom of the block.
  const down = await rect(menu);
  expect(down.y).toBeGreaterThanOrEqual(labelBox.y + labelBox.height);
  expect(down.y).toBeLessThan(labelBox.y + labelBox.height + 12);
  expect(Math.abs(down.x + down.width - (labelBox.x + labelBox.width))).toBeLessThan(2);
  await expectFullyClickable(page, menu);
  await menu.getByRole('menuitem', { name: 'TypeScript' }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Language: TypeScript' })).toBeVisible();
  expect(await rect(below)).toEqual(before);

  // Its label at the bottom edge of the window: the menu doesn't fit under it and there is more room above – it opens
  // upwards and is fully usable.
  await page.setViewportSize({ width: 1000, height: 600 });
  await below.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('```');
  await label.evaluate((el) => el.scrollIntoView({ block: 'end' }));
  const last = await rect(label);
  await label.click();
  await expect(menu).toBeVisible();
  expect(await direction(page)).toBe('up');
  const m = await rect(menu);
  expect(m.y + m.height).toBeLessThanOrEqual(last.y);
  expect(m.y + m.height).toBeGreaterThan(last.y - 12);
  expect(m.y).toBeGreaterThanOrEqual(0);
  await expectFullyClickable(page, menu);
  await menu.getByRole('menuitem', { name: 'Java', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Language: Java', exact: true })).toBeVisible();
});

test('the [[ picker and the ⌘K link menu float: the block below stays put', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 1400 });
  await emptyBlockAboveBelow(page);
  const below = page.getByText('Below', { exact: true });
  const before = await rect(below);

  await page.keyboard.type('see [[Getting');
  const picker = floating(page);
  await expect(picker.getByText('LINK TO PAGE')).toBeVisible();
  expect(await rect(below)).toEqual(before);
  await expectFullyClickable(page, picker);
  await page.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+k');
  const search = page.getByLabel('Search pages or paste a link');
  await expect(search).toBeFocused();
  expect(await rect(below)).toEqual(before);
  await search.press('Escape');
  await expect(search).toHaveCount(0);
  expect(await rect(below)).toEqual(before);
});
