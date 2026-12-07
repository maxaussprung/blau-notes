import { expect, test } from '@playwright/test';

// Automatic backups are all kept (the unit check `npm run test:backup` proves none is deleted); the setting says so.
for (const [name, size] of [['desktop', { width: 1200, height: 800 }], ['phone', { width: 375, height: 740 }]] as const) {
  test(`Settings → Backups: the automatic backup keeps all backups (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/settings');
    await expect(page.getByText('Back up automatically every morning (keeps all backups)', { exact: true })).toBeVisible();
    await expect(page.getByText(/keeps the last 30/)).toHaveCount(0);
  });
}
