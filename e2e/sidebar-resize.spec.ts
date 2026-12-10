import { expect, test, type Page } from '@playwright/test';
import { openWelcomePage } from './helpers';

/** The sidebar's right edge (wide layout). */
const edge = (page: Page) => page.getByRole('separator', { name: 'Resize sidebar' });

/** The sidebar's drawn width (the edge sits on its right border). */
const sidebarWidth = (page: Page) => edge(page).evaluate((el) => Math.round(el.parentElement!.getBoundingClientRect().width));

async function drag(page: Page, dx: number) {
  const box = (await edge(page).boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
}

const stored = (page: Page) => page.evaluate(() => (globalThis as any).__notesDev.deviceStore.getValue('sidebarWidth') ?? null);

test('desktop: dragging the sidebar edge resizes it, the width survives a reload, double-click resets', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWelcomePage(page);
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '260');
  expect(await sidebarWidth(page)).toBe(260);
  expect(await edge(page).evaluate((el) => getComputedStyle(el).cursor)).toBe('col-resize');

  // Wider: the page moves over, the width is saved on this device (not in the synced notes).
  const titleX = async () => (await page.getByText('Welcome 👋').boundingBox())!.x;
  const before = await titleX();
  await drag(page, 100);
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '360');
  expect(await sidebarWidth(page)).toBe(360);
  expect(await titleX()).toBeGreaterThan(before);
  expect(await stored(page)).toBe(360);
  expect(await page.evaluate(() => JSON.stringify((globalThis as any).__notesDev.store.getContent()).includes('sidebarWidth'))).toBe(false);

  // Kept after a restart.
  await page.reload();
  await expect(page.getByText('Welcome 👋')).toBeVisible();
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '360');

  // Never narrower than the minimum, never wider than the maximum.
  await drag(page, -400);
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '240');
  // At the minimum the space switcher, its star and the bottom rows still fit.
  await page.getByRole('button', { name: /Switch space$/ }).click();
  const star = page.getByRole('button', { name: 'Primary space, opens on startup' });
  await expect(star).toBeVisible();
  expect((await star.boundingBox())!.x + (await star.boundingBox())!.width).toBeLessThanOrEqual(240);
  await page.keyboard.press('Escape');
  for (const name of ['Trash', 'Settings']) await expect(page.getByText(name, { exact: true })).toBeInViewport();
  // The longest bottom row stays on one line.
  expect((await page.getByText('Keyboard shortcuts', { exact: true }).boundingBox())!.height).toBeLessThan(24);
  await drag(page, 600);
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '480');

  // Double-click: back to the default.
  await edge(page).dblclick();
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '260');
  expect(await stored(page)).toBe(null);
});

test('desktop: a narrower window clamps the sidebar so the page keeps its room; the chosen width comes back', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWelcomePage(page);
  await drag(page, 220);
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '480');

  await page.setViewportSize({ width: 900, height: 800 });
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '340');
  expect(await sidebarWidth(page)).toBe(340);
  expect(await stored(page)).toBe(480);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '480');
});

test('desktop: arrow keys on the focused edge resize the sidebar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWelcomePage(page);
  await edge(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '276');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '240');
  await page.keyboard.press('Home');
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '240');
  await page.keyboard.press('End');
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '480');
  expect(await stored(page)).toBe(480);
});

test('phone: no resize edge, the drawer is unchanged', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWelcomePage(page);
  await drag(page, 200);
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '460');

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(edge(page)).toHaveCount(0);
  await page.getByLabel('Open sidebar').click();
  const drawer = page.getByRole('dialog', { name: 'Sidebar' });
  await expect(drawer).toBeVisible();
  expect(Math.round((await drawer.boundingBox())!.width)).toBe(300);
});
