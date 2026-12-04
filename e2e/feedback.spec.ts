import { expect, type Page, test } from '@playwright/test';
import { openWelcomePage } from './helpers';

// Feedback is a dialog over the open page, like Keyboard shortcuts: the sidebar row, ⌘/Ctrl+Shift+I (toggles) and the
// old /feedback link open it; only one of the two dialogs is open at a time. Nothing goes to GitHub here:
// window.open is recorded instead.
const feedbackTitle = (page: Page) => page.getByRole('heading', { name: 'Feedback', exact: true });
const shortcutsTitle = (page: Page) => page.getByRole('heading', { name: 'Keyboard shortcuts & Markdown' });
const opened = (page: Page) => () => page.evaluate(() => (window as any).__opened as string[]);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.__opened = [];
    w.open = (url: string) => (w.__opened.push(String(url)), null);
  });
});

/** RN Web's Modal only listens for Esc once its fade-in has finished: retry until then. */
async function escapeCloses(page: Page, title: ReturnType<typeof feedbackTitle>) {
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(title).toBeHidden({ timeout: 500 });
  }).toPass();
}

test('desktop: the sidebar row shows the key and opens the dialog over the page; Esc and the backdrop close it', async ({ page }) => {
  await openWelcomePage(page);
  const url = page.url();
  const row = page.getByRole('navigation', { name: 'Sidebar' }).getByText('Feedback', { exact: true });
  await expect(page.getByText(/^(⌘⇧I|Ctrl\+Shift\+I)$/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Send feedback/ })).toHaveCount(0); // the old ＋

  await row.click();
  await expect(feedbackTitle(page)).toBeVisible();
  await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
  expect(page.url()).toBe(url); // the page underneath stays
  await escapeCloses(page, feedbackTitle(page));
  await expect(page.getByText('Welcome 👋')).toBeVisible();

  await row.click();
  await expect(feedbackTitle(page)).toBeVisible();
  await page.mouse.click(5, 400); // the backdrop, left of the card
  await expect(feedbackTitle(page)).toBeHidden();
});

test('⌘/Ctrl+Shift+I toggles the dialog; it and the shortcuts dialog never stack', async ({ page }) => {
  await openWelcomePage(page);
  await page.keyboard.press('ControlOrMeta+Shift+I');
  await expect(feedbackTitle(page)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+Shift+I');
  await expect(feedbackTitle(page)).toBeHidden();

  await page.keyboard.press('ControlOrMeta+Shift+I');
  await expect(feedbackTitle(page)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+/');
  await expect(shortcutsTitle(page)).toBeVisible();
  await expect(feedbackTitle(page)).toBeHidden();
  await page.keyboard.press('ControlOrMeta+Shift+I');
  await expect(feedbackTitle(page)).toBeVisible();
  await expect(shortcutsTitle(page)).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Feedback', exact: true })).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts & Markdown' })).toHaveCount(0);
});

test('the old /feedback link opens the dialog over the home page', async ({ page }) => {
  await page.goto('/feedback');
  await expect(feedbackTitle(page)).toBeVisible();
  await expect(page).toHaveURL(/\/page\//);
  await escapeCloses(page, feedbackTitle(page));
  await expect(page.getByText('Welcome 👋')).toBeVisible();
});

test("the page's content is the page underneath; Open on GitHub opens the prefilled issue form", async ({ page }) => {
  await openWelcomePage(page);
  await page.keyboard.press('ControlOrMeta+Shift+I');
  await page.getByRole('radio', { name: 'enhancement' }).click();
  await page.getByRole('checkbox', { name: "Include this page's content" }).click();
  const preview = page.getByLabel('Attached to the issue');
  await expect(preview).toContainText('Welcome 👋');

  await page.getByLabel('Title', { exact: true }).fill('A test title');
  await page.getByRole('button', { name: 'Open on GitHub…' }).click();
  await expect.poll(opened(page)).toHaveLength(1);
  const sent = new URL((await opened(page)())[0]);
  expect(sent.origin + sent.pathname).toMatch(/^https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/new$/);
  expect(sent.searchParams.get('template')).toBe('feature.yml');
  expect(sent.searchParams.get('title')).toBe('A test title');
  expect([...sent.searchParams.values()].join('\n')).toContain('Welcome 👋');
  await expect(feedbackTitle(page)).toBeHidden(); // sent: the dialog closes
});

test('feedback kept by older versions shows under "Earlier feedback" until removed', async ({ page }) => {
  await openWelcomePage(page);
  await page.keyboard.press('ControlOrMeta+Shift+I');
  await expect(feedbackTitle(page)).toBeVisible();
  await expect(page.getByText('Earlier feedback')).toHaveCount(0);

  await page.evaluate(() =>
    (globalThis as any).__notesDev.store.setRow('feedback', 'old1', { title: 'An old wish', body: 'More colours', kind: 'idea', createdAt: 1 }),
  );
  await expect(page.getByText('Earlier feedback')).toBeVisible();
  await expect(page.getByText('An old wish')).toBeVisible();
  await page.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Earlier feedback')).toHaveCount(0);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the drawer row opens the dialog near full-screen; no key shown', async ({ page }) => {
    await openWelcomePage(page);
    await page.getByLabel('Open sidebar').tap();
    const drawer = page.getByRole('dialog', { name: 'Sidebar' });
    await expect(drawer.getByText('Feedback', { exact: true })).toBeVisible();
    await expect(drawer.getByText(/^(⌘⇧I|Ctrl\+Shift\+I)$/)).toHaveCount(0);
    await drawer.getByText('Feedback', { exact: true }).tap();
    await expect(feedbackTitle(page)).toBeVisible();
    await expect(drawer).toHaveCount(0);
    const card = await page.getByRole('dialog', { name: 'Feedback' }).boundingBox();
    expect(card!.width).toBeGreaterThan(340);
    expect(card!.height).toBeGreaterThan(700);
    await page.getByRole('button', { name: 'Close (Esc)' }).tap();
    await expect(feedbackTitle(page)).toBeHidden();
  });
});
