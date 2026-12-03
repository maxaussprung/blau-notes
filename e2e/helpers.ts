import { expect, type Page } from '@playwright/test';

/**
 * Open the app with fresh storage (each test gets a new browser context, so IndexedDB is empty)
 * and wait for the seeded welcome page.
 */
export async function openWelcomePage(page: Page) {
  await page.goto('/');
  await expect(page.getByText('Welcome 👋')).toBeVisible();
}

/** Click the empty area below the blocks: a new empty text block, focused. */
export async function addBlock(page: Page) {
  await page.getByLabel('Add a block').click();
  await expect(page.getByPlaceholder("Type '/' for commands")).toBeFocused();
}

/**
 * Texts of the live blocks on the open page, in order – read from the store (development builds
 * expose it as `__notesDev`), so "one block with a line break" and "two blocks" can be told apart.
 */
export function blockTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const pageId = decodeURIComponent(location.pathname.split('/').pop() ?? '');
    const store = (globalThis as any).__notesDev.store;
    const rows = Object.values(store.getTable('blocks')) as { pageId: string; trashedAt: number; order: number; text: string }[];
    return rows
      .filter((b) => b.pageId === pageId && !b.trashedAt)
      .sort((a, b) => a.order - b.order)
      .map((b) => b.text);
  });
}

/** The last `n` block texts on the open page, for `expect.poll`. */
export const lastBlocks = (page: Page, n: number) => async () => (await blockTexts(page)).slice(-n);
