import { expect, test } from '@playwright/test';
import { openWelcomePage } from './helpers';

/** Makes the browser's storage fail to open while `window.__breakStorage` is true (before the app loads). */
async function breakStorage(page: import('@playwright/test').Page) {
  await page.addInitScript(() => {
    (window as any).__breakStorage = true;
    const open = indexedDB.open.bind(indexedDB);
    (indexedDB as any).open = (...args: [string, number?]) => {
      if ((window as any).__breakStorage) throw new DOMException('Storage is broken', 'UnknownError');
      return open(...args);
    };
  });
}

test('storage that can’t be read: a plain message and Try again, never an empty app', async ({ page }) => {
  await breakStorage(page);
  await page.goto('/');
  await expect(page.getByText('Your notes couldn’t be opened')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  // No welcome space was seeded and nothing of the app is shown.
  await expect(page.getByText('Welcome 👋')).toHaveCount(0);
  expect(await page.evaluate(() => (globalThis as any).__notesDev.store.getRowCount('spaces'))).toBe(0);

  // Still broken: Try again shows the message again.
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

  // Fixed: Try again opens the app.
  await page.evaluate(() => ((window as any).__breakStorage = false));
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Welcome 👋')).toBeVisible();
});

test('opening the welcome space is not an edit; typing in it is', async ({ page }) => {
  const pristine = () => page.evaluate(() => (globalThis as any).__notesDev.localStore.getValue('pristine'));
  await openWelcomePage(page);
  await page.waitForTimeout(500);
  expect(await pristine()).toBe(true);
  await page.getByText('Checkboxes stay on their page').click();
  await page.keyboard.type('!');
  await expect.poll(pristine).toBe(false);
});

test('the web app asks the browser to keep its storage (not cleared when the disk runs low)', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__persistAsked = 0;
    const s = navigator.storage as any;
    s.persisted = async () => false;
    s.persist = async () => {
      (window as any).__persistAsked++;
      return true;
    };
  });
  await openWelcomePage(page);
  await expect.poll(() => page.evaluate(() => (window as any).__persistAsked)).toBe(1);
});

test('storage the browser already keeps: no second request', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__persistAsked = 0;
    const s = navigator.storage as any;
    s.persisted = async () => true;
    s.persist = async () => {
      (window as any).__persistAsked++;
      return true;
    };
  });
  await openWelcomePage(page);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__persistAsked)).toBe(0);
});
