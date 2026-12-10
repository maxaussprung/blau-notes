import { expect, test, type Page } from '@playwright/test';
import { createSyncKey } from '../src/lib/syncKey';
import { addBlock, blockTexts, openWelcomePage } from './helpers';
import { startSyncServer } from './nodeHelpers.mjs';

// Typing key by key keeps every key. The open notebook looks at what other windows saved once a second; that look
// used to put the saved copy in place of the notes in memory, so keys typed while it read the copy were lost (the
// text cut, letters gone – and then saved like that). Seen first on notebooks that sync. Opening the notes database
// is slowed down here (as with a few MB of notes on a slow disk), so that each look takes long enough for keys to
// land in it. Two windows of the same notebook (the desktop app opens notebooks in windows, the web app in tabs)
// still see each other's edits, and neither loses keys.

const sizes = [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const;

const SLOW_OPEN_MS = 150;
const TEXT = 'the quick brown fox jumps over the lazy dog ';

for (const [name, size] of sizes) {
  test(`${name}: typing key by key keeps every key while the notebook syncs`, async ({ page }) => {
    test.setTimeout(180_000);
    const server = await startSyncServer();
    try {
      await slowNotesDatabase(page);
      await page.setViewportSize(size);
      await openWelcomePage(page);
      await page.evaluate(
        async ([url, key]) => {
          const dev = (globalThis as any).__notesDev;
          const problem = await dev.sync.turnOnSync(url, key, true);
          if (problem) throw new Error(problem);
          return dev.sync.setNotebookSync('main', true);
        },
        [server.url, createSyncKey()] as const,
      );
      await page.reload();
      await expect(page.getByText('Welcome 👋')).toBeVisible();
      await waitUntilSynced(page, name === 'phone');
      await watchShrinking(page);

      for (let round = 0; round < 3; round++) {
        await addBlock(page);
        const text = `${round} ${TEXT.repeat(2)}`;
        await page.keyboard.type(text, { delay: 15 });
        await expect.poll(async () => (await blockTexts(page)).at(-1)).toBe(text);
        await page.keyboard.press('Escape');
        expect(await shrunk(page)).toEqual([]);
      }
      // What was saved is what was typed: after a reload the text is still all there.
      await page.waitForTimeout(1500);
      await page.reload();
      await expect(page.getByText('Welcome 👋')).toBeVisible();
      const texts = await blockTexts(page);
      for (let round = 0; round < 3; round++) expect(texts).toContain(`${round} ${TEXT.repeat(2)}`);
    } finally {
      server.stop();
    }
  });
}

test('two windows of the same notebook see each other’s typing and lose no keys', async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await slowNotesDatabase(page);
  await openWelcomePage(page);
  const other = await context.newPage();
  await other.setViewportSize({ width: 1280, height: 800 });
  await slowNotesDatabase(other);
  await other.goto(page.url());
  await expect(other.getByText('Welcome 👋')).toBeVisible();
  await watchShrinking(page);
  await watchShrinking(other);

  const first = `first window ${TEXT}`;
  await page.bringToFront();
  await addBlock(page);
  await page.keyboard.type(first, { delay: 15 });
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await blockTexts(page)).at(-1)).toBe(first);
  await expect.poll(async () => (await blockTexts(other)).at(-1), { timeout: 15_000 }).toBe(first);

  const second = `second window ${TEXT}`;
  await other.bringToFront();
  await addBlock(other);
  await other.keyboard.type(second, { delay: 15 });
  await other.keyboard.press('Escape');
  await expect.poll(async () => (await blockTexts(other)).at(-1)).toBe(second);
  await expect.poll(async () => (await blockTexts(page)).at(-1), { timeout: 15_000 }).toBe(second);
  expect(await blockTexts(page)).toContain(first);
  expect(await blockTexts(other)).toContain(first);
  expect(await shrunk(page)).toEqual([]);
  expect(await shrunk(other)).toEqual([]);
});

/** Waits until the notebook says it is synced (phone: looks in the sidebar drawer and closes it again). */
async function waitUntilSynced(page: Page, phone: boolean) {
  if (phone) await page.getByLabel('Open sidebar').click();
  await expect(page.getByRole('button', { name: /^Notebook: My notes\. Synced\. Switch notebook$/ })).toBeVisible({ timeout: 20_000 });
  if (phone) await page.getByLabel('Close sidebar').click();
}

/** Every opening of the notes database ("notit") answers SLOW_OPEN_MS late (set up before the page loads). */
async function slowNotesDatabase(page: Page) {
  await page.addInitScript((delay) => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (this: IDBFactory, dbName: string, version?: number) {
      const req = open.call(this, dbName, version as number);
      if (dbName !== 'notit') return req;
      const desc = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'onsuccess')!;
      Object.defineProperty(req, 'onsuccess', {
        configurable: true,
        get: () => desc.get!.call(req),
        set: (fn: ((e: Event) => void) | null) => desc.set!.call(req, fn ? (e: Event) => setTimeout(() => fn.call(req, e), delay) : null),
      });
      return req;
    };
  }, SLOW_OPEN_MS);
}

/**
 * From now on, notes down every time a block's text stops starting with what it was before: while typing at the end
 * of a block its text may only grow, so any step back is a lost key.
 */
async function watchShrinking(page: Page) {
  await page.evaluate(() => {
    const dev = (globalThis as any).__notesDev;
    const w = globalThis as any;
    w.__shrunk = [] as string[];
    const last = new Map<string, string>();
    dev.store.addCellListener('blocks', null, 'text', (_s: unknown, rowId: string, _c: unknown, text: unknown) => {
      const before = last.get(rowId) ?? '';
      const now = String(text ?? '');
      if (before && !now.startsWith(before)) w.__shrunk.push(`${JSON.stringify(before)} → ${JSON.stringify(now)}`);
      last.set(rowId, now);
    });
  });
}
const shrunk = (page: Page) => page.evaluate(() => (globalThis as any).__shrunk as string[]);
