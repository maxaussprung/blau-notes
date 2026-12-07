import { expect, test, type Page } from '@playwright/test';
import { openWelcomePage } from './helpers';

// Naming a new space right away: every letter typed lands in the title and is still there after the page is
// reloaded at once – even while a save to IndexedDB is still in flight (the letters typed during it are kept in
// the unsaved-edits journal, src/data/persist.web.ts).

/** Saves take a while, as with a few MB of notes: each IndexedDB connection opens 300 ms late. */
async function slowStorage(page: Page) {
  await page.evaluate(() => {
    const open = indexedDB.open.bind(indexedDB);
    (indexedDB as any).open = (name: string, version?: number) => {
      const req = version === undefined ? open(name) : open(name, version);
      const desc = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!;
      let handler: ((e: Event) => void) | null = null;
      Object.defineProperty(req, 'onsuccess', {
        get: () => handler,
        set(h) {
          handler = h;
          desc.set!.call(req, (e: Event) => setTimeout(() => handler?.call(req, e), 300));
        },
      });
      return req;
    };
  });
}

const TITLE = 'Work and everything else';

for (const [name, size] of [
  ['desktop', { width: 1200, height: 800 }],
  ['phone', { width: 390, height: 740 }],
] as const) {
  test(`${name}: a new space's name typed right away keeps every letter, also after a reload`, async ({ page }) => {
    await page.setViewportSize(size);
    await openWelcomePage(page);
    await slowStorage(page);

    if (name === 'phone') await page.getByLabel('Open sidebar').click();
    await page.getByRole('button', { name: /Switch space$/ }).click();
    await page.getByText('New space').click();
    const title = page.getByRole('textbox', { name: 'Untitled' });
    await expect(title).toBeFocused();
    await page.keyboard.type(TITLE); // no delay between keys
    await expect(title).toHaveValue(TITLE);

    // Reload at once, while the save of the first letters is still in flight.
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Untitled' })).toHaveValue(TITLE);
  });
}
