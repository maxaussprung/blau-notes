import { expect, test, type Page } from '@playwright/test';
import { openWelcomePage } from './helpers';

/** The sidebar (phone: opened as a drawer) with the space switcher open. */
async function openSwitcher(page: Page, phone: boolean) {
  if (phone) await page.getByLabel('Open sidebar').click();
  await page.getByRole('button', { name: /Switch space$/ }).click();
  await expect(page.getByRole('group', { name: 'Spaces' })).toBeVisible();
}

const rootOf = (page: Page, title: string) =>
  page.evaluate((title) => {
    const s = (globalThis as any).__notesDev.store;
    const id = s.getRowIds('spaces').find((id: string) => s.getCell('pages', s.getCell('spaces', id, 'rootPageId'), 'title') === title);
    return String(s.getCell('spaces', id, 'rootPageId'));
  }, title);

for (const [name, size] of [
  ['desktop', { width: 1200, height: 800 }],
  ['phone', { width: 375, height: 740 }],
] as const) {
  test(`${name}: a star marks the primary space, moves on tap and opens at start`, async ({ page }) => {
    const phone = name === 'phone';
    await page.setViewportSize(size);
    await openWelcomePage(page);

    // A second space.
    await openSwitcher(page, phone);
    await page.getByText('New space').click();
    await expect(page.getByRole('textbox', { name: 'Untitled' })).toBeFocused();
    await page.keyboard.type('Work');
    await expect.poll(() => rootOf(page, 'Work')).not.toBe('undefined');
    const workRoot = await rootOf(page, 'Work');
    await expect(page).toHaveURL(new RegExp(`/page/${workRoot}`));

    // Go back to the first space, so the start page tells the two apart.
    const firstRoot = await rootOf(page, 'My Space');
    await page.goto(`/page/${firstRoot}`);
    await expect(page.getByText('Welcome 👋')).toBeVisible();

    await openSwitcher(page, phone);
    const primary = page.getByRole('button', { name: 'Primary space, opens on startup' });
    const makeWork = page.getByRole('button', { name: 'Make Work the primary space' });
    await expect(primary).toHaveCount(1);
    await expect(primary).toHaveAttribute('aria-pressed', 'true');
    await expect(makeWork).toHaveAttribute('aria-pressed', 'false');
    if (phone) expect((await makeWork.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    // Tapping the outline star moves it – without switching space or closing the switcher.
    await makeWork.click();
    await expect(page.getByRole('button', { name: 'Make My Space the primary space' })).toHaveAttribute('aria-pressed', 'false');
    await expect(primary).toHaveCount(1);
    await expect(page.getByRole('button', { name: /the primary space$/ })).toHaveCount(1);
    await expect(page.getByRole('group', { name: 'Spaces' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/page/${firstRoot}`));

    // The filled star does nothing.
    await primary.click({ force: true });
    await expect(primary).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Make My Space the primary space' })).toHaveCount(1);

    // Start: `/` opens the starred space.
    await page.waitForTimeout(500); // let the change reach storage
    await page.goto('/');
    await expect(page).toHaveURL(new RegExp(`/page/${workRoot}`));
  });
}

test('desktop: hovering a space’s star or trash lights a small square around the icon, not the whole button', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 800 });
  await openWelcomePage(page);
  await openSwitcher(page, false);
  await page.getByText('New space').click();
  await page.keyboard.type('Work');
  await openSwitcher(page, false);
  const star = page.getByRole('button', { name: /^Make .* the primary space$/ });
  await star.hover();
  const lit = await star.evaluate((button) => {
    const painted = [button, ...button.querySelectorAll('*')].filter((el) => {
      const bg = getComputedStyle(el).backgroundColor;
      return bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent' && !el.closest('svg');
    });
    return painted.map((el) => el.getBoundingClientRect()).map((r) => ({ w: r.width, h: r.height }));
  });
  const button = (await star.boundingBox())!;
  expect(lit).toHaveLength(1);
  expect(lit[0].h).toBeLessThanOrEqual(26);
  expect(lit[0].h).toBeLessThan(button.height);
  // Star and trash sit close together: narrow buttons, side by side.
  const trash = (await page.getByRole('button', { name: /^Move space .* to trash$/ }).last().boundingBox())!;
  expect(button.width).toBeLessThanOrEqual(28);
  expect(Math.abs(trash.x - (button.x + button.width))).toBeLessThanOrEqual(1);
});
