import { expect, type Page, test } from '@playwright/test';
import { openWelcomePage } from './helpers';

// The desktop app has no native menu on Windows (NATIVE_MENU in src-tauri/src/lib.rs), so the page handles the
// menu's keys itself; on macOS / Linux the menu's accelerators do, and the page must not act a second time.
// Here the Tauri global API is a stub (events never fire, invoke records the command) and the user agent picks
// the platform.
const WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0';
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

async function stubTauri(page: Page) {
  await page.addInitScript(() => {
    const w = window as any;
    w.__invoked = [];
    w.__TAURI__ = {
      event: { listen: () => Promise.resolve(() => {}) },
      core: { invoke: (cmd: string) => (w.__invoked.push(cmd), new Promise(() => {})) },
      app: { getVersion: () => Promise.resolve('0.0.0') },
    };
  });
}
const shortcutsTitle = (page: Page) => page.getByRole('heading', { name: 'Keyboard shortcuts & Markdown' });
const feedbackTitle = (page: Page) => page.getByRole('heading', { name: 'Feedback', exact: true });

test.describe('Windows desktop app (no menu bar)', () => {
  test.use({ userAgent: WINDOWS_UA });
  test.beforeEach(async ({ page }) => {
    await stubTauri(page);
    await openWelcomePage(page);
  });

  test('Ctrl+Shift+I, Ctrl+/ , Ctrl+, and Ctrl+N work without the menu', async ({ page }) => {
    await page.keyboard.press('Control+Shift+I');
    await expect(feedbackTitle(page)).toBeVisible();
    await page.keyboard.press('Control+Shift+I');
    await expect(feedbackTitle(page)).toBeHidden();

    await page.keyboard.press('Control+/');
    await expect(shortcutsTitle(page)).toBeVisible();
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(shortcutsTitle(page)).toBeHidden({ timeout: 500 });
    }).toPass();

    await page.keyboard.press('Control+,');
    await expect(page).toHaveURL(/\/settings$/);

    await page.goBack();
    await expect(page.getByText('Welcome 👋')).toBeVisible();
    const before = page.url();
    await page.keyboard.press('Control+n');
    await expect(page).toHaveURL(/\/page\/[^/?]+\?focusTitle=1/);
    expect(page.url()).not.toBe(before);
  });

  test('Settings → About checks for updates', async ({ page }) => {
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Check for updates' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__invoked as string[])).toContain('check_update');
    await expect(page.getByText('Checking for updates…')).toBeVisible();
  });
});

test.describe('macOS desktop app (native menu)', () => {
  test.use({ userAgent: MAC_UA });
  test.beforeEach(async ({ page }) => {
    await stubTauri(page);
    await openWelcomePage(page);
  });

  test('the menu keys are left to the menu', async ({ page }) => {
    const url = page.url();
    await page.keyboard.press('Meta+/');
    await page.keyboard.press('Meta+,');
    await page.keyboard.press('Meta+Shift+I');
    await page.waitForTimeout(300);
    await expect(shortcutsTitle(page)).toBeHidden();
    await expect(feedbackTitle(page)).toBeHidden();
    expect(page.url()).toBe(url);
  });
});

test('browser: no "Check for updates" in Settings', async ({ page }) => {
  await page.goto('/settings');
  await expect(page.getByText('About', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check for updates' })).toHaveCount(0);
});
