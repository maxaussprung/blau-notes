import { expect, test } from '@playwright/test';
import { openWelcomePage } from './helpers';
import { releasedBackups } from './nodeHelpers.mjs';

// The app is called Notit (before: Blau Notes, Simple Notes). Its storage got new names without a migration, so
// notes from before the rename come back through sync or a backup – old backup files must keep importing.

test('the page title and Settings say Notit, no old name', async ({ page }) => {
  await openWelcomePage(page);
  await expect(page).toHaveTitle(/Notit/);
  await page.goto('/settings');
  await expect(page.getByText(/^Notit .*Note \+ tit/)).toBeVisible();
  await expect(page.getByText(/Blau Notes|Simple Notes|Blaumeise/)).toHaveCount(0);
  await expect(page).toHaveTitle(/Notit/);
});

test('the app keeps its notes under the Notit names', async ({ page }) => {
  await openWelcomePage(page);
  const names = async () => (await page.evaluate(() => indexedDB.databases())).map((d) => d.name ?? '');
  await expect.poll(names).toEqual(expect.arrayContaining(['notit', 'notit-local']));
  expect((await names()).filter((n) => /notes-app|blau|simple/i.test(n))).toEqual([]);
});

for (const { tag, path } of releasedBackups()) {
  test(`a backup file made by ${tag} (before the rename) imports`, async ({ page }) => {
    expect(path, `${tag} has a backup file`).not.toBe('');
    await openWelcomePage(page);
    await page.goto('/settings');
    const chooser = page.waitForEvent('filechooser');
    await page.getByText('Import backup…', { exact: true }).click();
    await (await chooser).setFiles(path);
    await page.getByText('Merge into my notes', { exact: true }).click();
    await expect(page.getByText(/^Merged: /)).toBeVisible({ timeout: 30_000 });
    // The welcome space plus that release's spaces.
    expect(await page.evaluate(() => (globalThis as any).__notesDev.store.getRowCount('spaces'))).toBeGreaterThan(1);
  });
}
