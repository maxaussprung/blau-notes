import { expect, type Page, test } from '@playwright/test';
import { openWelcomePage } from './helpers';

const local = (page: Page, key: string) => page.evaluate((k) => (globalThis as any).__notesDev.localStore.getValue(k), key);

// Before a new version's first start the app keeps a copy of the notes (unit check: `npm run test:preupdate`). This
// browser has no backup folder chosen, so the copy goes into the app's own storage and Settings → Backups offers
// to restore it.
for (const [name, size] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 780 }]] as const) {
  test(`a new version's first start keeps a restorable copy of the notes (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await openWelcomePage(page);
    // First install: the version is recorded, no copy is made.
    await expect.poll(() => local(page, 'lastVersion')).toBeTruthy();
    const current = await local(page, 'lastVersion');
    expect(await local(page, 'preUpdateCopyAt')).toBeUndefined();
    await page.goto('/settings');
    await expect(page.getByText('Back up automatically every morning (keeps all backups)')).toBeVisible();
    await expect(page.getByRole('button', { name: /Restore the copy from before the update/ })).toHaveCount(0);

    // Pretend an older version ran last, then start again: an update.
    await page.evaluate(() => (globalThis as any).__notesDev.localStore.setValue('lastVersion', '0.0.1'));
    await page.waitForTimeout(500); // let the device-local store save
    await page.reload();
    await expect.poll(() => local(page, 'lastVersion'), { timeout: 15_000 }).toBe(current);
    expect(await local(page, 'preUpdateCopyVersion')).toBe(current);

    const restore = page.getByRole('button', { name: /Restore the copy from before the update/ });
    await expect(restore).toBeVisible();
    await expect(page.getByText(`Before version ${current} first started, the app kept a copy of your notes`, { exact: false })).toBeVisible();
    await restore.click();
    // The normal import panel, with the welcome space in it.
    await expect(page.getByText(/^Backup from /)).toBeVisible();
    await expect(page.getByText(/Spaces: /)).toBeVisible();
    await page.getByRole('button', { name: 'Merge into my notes' }).click();
    await expect(page.getByText(/^Merged: /)).toBeVisible();
  });
}
