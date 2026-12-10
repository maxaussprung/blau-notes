import { expect, test, type Page } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';

// Notebooks: several sets of spaces on one device, switched at the top of the sidebar and managed in Settings →
// Notebooks (rename, delete, open in a new window). Each lives in its own databases inside the browser; switching
// reloads the page into the other one. At phone and desktop width.

const sizes = [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const;

/** Opens the notebook dropdown (phone: the sidebar drawer first). */
async function openNotebooks(page: Page, phone: boolean) {
  await openDrawer(page, phone);
  await page.getByRole('button', { name: /^Notebook: .*Switch notebook$/ }).click();
  await expect(page.getByRole('group', { name: 'Notebooks' })).toBeVisible();
}
/** Phone: the sidebar is a drawer – open it unless it is open already. */
async function openDrawer(page: Page, phone: boolean) {
  if (phone && !(await page.getByRole('dialog', { name: 'Sidebar' }).isVisible())) await page.getByLabel('Open sidebar').click();
}
/** The switcher's "Manage notebooks…": Settings, scrolled to the notebook list, its heading focused. */
async function manageNotebooks(page: Page, phone: boolean) {
  await openNotebooks(page, phone);
  await page.getByRole('button', { name: 'Manage notebooks…' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  const heading = page.getByRole('heading', { name: 'Notebooks', exact: true });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await expect(page.getByRole('dialog', { name: 'Sidebar' })).toHaveCount(0); // phone: the drawer closed
}
async function closeDrawer(page: Page, phone: boolean) {
  if (phone && (await page.getByRole('dialog', { name: 'Sidebar' }).isVisible())) await page.getByLabel('Close sidebar').click();
}
/** Whether the device store as saved in IndexedDB mentions `key` (TinyBase keeps a mergeable store in the object store `m`). */
const savedInDeviceStore = (page: Page, key: string) =>
  page.evaluate(
    (key) =>
      new Promise<boolean>((resolve) => {
        const req = indexedDB.open('notit-notebooks');
        req.onsuccess = () => {
          try {
            const all = req.result.transaction('m').objectStore('m').getAll();
            all.onsuccess = () => {
              resolve(JSON.stringify(all.result).includes(JSON.stringify(key)));
              req.result.close();
            };
          } catch {
            resolve(false);
          }
        };
        req.onerror = () => resolve(false);
      }),
    key,
  );
/** Does `action`, which loads the page again in another notebook, and waits for that. */
async function reloading(page: Page, action: () => Promise<unknown>) {
  const loaded = page.waitForEvent('load');
  await action();
  await loaded;
}
const switcher = (page: Page, name: string) => page.getByRole('button', { name: `Notebook: ${name}. Switch notebook` });
const databases = (page: Page) => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort());

for (const [name, size] of sizes) {
  test(`${name}: make, switch, rename and delete notebooks; notes stay in theirs`, async ({ page }) => {
    const phone = name === 'phone';
    await page.setViewportSize(size);
    await openWelcomePage(page);
    await openDrawer(page, phone);
    await expect(switcher(page, 'My notes')).toBeVisible();
    await closeDrawer(page, phone);

    // New notebook…: asks a name, then opens it – one space named after it, no welcome tour.
    await openNotebooks(page, phone);
    await page.getByRole('button', { name: 'New notebook…' }).click();
    await expect(page.getByRole('dialog', { name: 'New notebook' })).toBeVisible();
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByText('Give the notebook a name.')).toBeVisible();
    await page.getByRole('textbox', { name: 'Name' }).fill('my notes');
    await page.getByRole('button', { name: 'Create' }).click();
    await expect(page.getByText('There is already a notebook called “My notes”.')).toBeVisible();
    await page.getByRole('textbox', { name: 'Name' }).fill('Work');
    await reloading(page, () => page.getByRole('button', { name: 'Create' }).click());
    await openDrawer(page, phone);
    await expect(switcher(page, 'Work')).toBeVisible();
    await expect(page.getByText('Welcome 👋')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Space: Work\. Switch space$/ })).toBeVisible();
    await closeDrawer(page, phone);

    // Write something in Work; it is still there after a reload (the window stays in its notebook).
    await addBlock(page);
    await page.keyboard.type('Only in Work');
    await page.keyboard.press('Escape');
    await page.reload();
    await expect(page.getByText('Only in Work')).toBeVisible();
    expect(await databases(page)).toEqual(expect.arrayContaining(['notit', 'notit-local', 'notit-notebooks']));
    expect((await databases(page)).filter((n) => n?.startsWith('notit-nb-'))).toHaveLength(2);

    // Switch to My notes: its own notes, not Work's.
    await openNotebooks(page, phone);
    await reloading(page, () => page.getByRole('button', { name: 'Open notebook My notes' }).click());
    await expect(page.getByText('Welcome 👋')).toBeVisible();
    await expect(page.getByText('Only in Work')).toHaveCount(0);
    // A reload opens the one opened last.
    await page.reload();
    await expect(page.getByText('Welcome 👋')).toBeVisible();

    // The switcher only switches: no actions on its rows; they are in Settings.
    await openNotebooks(page, phone);
    await expect(page.getByRole('button', { name: /^(Rename|Delete) notebook/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Manage notebooks…' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Rename Work: Manage notebooks… → Settings.
    await manageNotebooks(page, phone);
    await expect(page.getByRole('group', { name: 'My notes, open' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Work', exact: true })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Notebooks' }).getByRole('switch')).toHaveCount(0); // sync is off: no sync switches
    await page.getByRole('button', { name: 'Rename notebook “Work”' }).click();
    await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Work');
    await page.getByRole('textbox', { name: 'Name' }).fill('Job');
    await page.getByRole('dialog', { name: 'Rename notebook' }).getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Rename notebook' })).toHaveCount(0);
    await expect(page.getByRole('group', { name: 'Job', exact: true })).toBeVisible();
    await openNotebooks(page, phone);
    await expect(page.getByRole('button', { name: 'Open notebook Job' })).toBeVisible();

    // Back in Job, delete it: a plain question naming its pages; a backup is saved (downloaded) first.
    await reloading(page, () => page.getByRole('button', { name: 'Open notebook Job' }).click());
    await expect(page.getByText('Only in Work')).toBeVisible();
    await manageNotebooks(page, phone);
    await expect(page.getByRole('group', { name: 'Job, open' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete notebook “Job”' }).click();
    const question = page.getByRole('dialog', { name: 'Delete notebook “Job”?' });
    await expect(question).toContainText('“Job” and its 1 page will be deleted from this device. A backup of it is saved first');
    // One question, one way on: no "Only on this device" / "Everywhere", and nothing about a server (it doesn't sync).
    await expect(question.getByRole('button')).toHaveText(['Cancel', 'Delete notebook']);
    await expect(question).not.toContainText('server');
    const download = page.waitForEvent('download');
    await reloading(page, () => question.getByRole('button', { name: 'Delete notebook' }).click());
    expect((await download).suggestedFilename()).toMatch(/^notit-Job-before-delete-\d{4}-\d\d-\d\d-\d{6}\.zip$/);
    // Then My notes opens; Job and its databases are gone.
    await expect(page.getByText('Welcome 👋')).toBeVisible();
    await expect.poll(async () => (await databases(page)).filter((n) => n?.startsWith('notit-nb-'))).toEqual([]);
    await openNotebooks(page, phone);
    await expect(switcher(page, 'My notes')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Open notebook / })).toHaveCount(0);
    // The last notebook can't be deleted: no button for it.
    await page.keyboard.press('Escape');
    await closeDrawer(page, phone);
    await page.goto('/settings');
    await expect(page.getByRole('group', { name: 'My notes, open' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Delete notebook/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Rename notebook “My notes”' })).toBeVisible();

    // "New notebook…" under the list: the same dialog as in the switcher.
    await page.getByRole('button', { name: 'New notebook…' }).click();
    await expect(page.getByRole('dialog', { name: 'New notebook' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
  });

  test(`${name}: Settings → Notebooks rows keep touch-sized buttons and fit the width`, async ({ page }) => {
    const phone = name === 'phone';
    await page.setViewportSize(size);
    await openWelcomePage(page);
    await openNotebooks(page, phone);
    await page.getByRole('button', { name: 'New notebook…' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('A notebook with a rather long name for a phone');
    await reloading(page, () => page.getByRole('button', { name: 'Create' }).click());
    await manageNotebooks(page, phone);
    const row = page.getByRole('group', { name: 'A notebook with a rather long name for a phone, open' });
    const rename = row.getByRole('button', { name: /^Rename notebook/ });
    const del = row.getByRole('button', { name: /^Delete notebook/ });
    const [r, d, list] = [await rename.boundingBox(), await del.boundingBox(), await page.getByRole('list', { name: 'Notebooks' }).boundingBox()];
    expect(r!.height).toBe(phone ? 44 : 32);
    expect(d!.x + d!.width).toBeLessThanOrEqual(list!.x + list!.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test(`${name}: the notebook, space and To-dos rows line up their icons and labels`, async ({ page }) => {
    await page.setViewportSize(size);
    await openWelcomePage(page);
    await openDrawer(page, name === 'phone');
    const nav = page.getByRole('navigation', { name: 'Sidebar' });
    const rows = [
      [nav.getByRole('button', { name: /^Notebook: / }), 'My notes'],
      [nav.getByRole('button', { name: /^Space: / }), 'My Space'],
      [nav.getByRole('button', { name: /^To-dos/ }), 'To-dos'],
    ] as const;
    const spots = [];
    for (const [row, label] of rows) {
      const icon = await row.locator(':scope > *').first().boundingBox();
      const text = await row.getByText(label, { exact: true }).boundingBox();
      spots.push({ iconCentre: Math.round(icon!.x + icon!.width / 2), text: Math.round(text!.x) });
    }
    expect(spots[1]).toEqual(spots[0]);
    expect(spots[2]).toEqual(spots[0]);
  });

  test(`${name}: Settings show where the notes are stored and warn that the browser keeps them`, async ({ page }) => {
    const phone = name === 'phone';
    await page.setViewportSize(size);
    await openWelcomePage(page);
    const warning = /Your notes are only stored in this browser\. Clearing browser data – or, in Safari, not opening Notit for 7 days – deletes them\. Turn on sync or make backups\./;

    // Sidebar: once, until dismissed.
    if (phone) await page.getByLabel('Open sidebar').click();
    const hint = page.getByRole('note', { name: 'Where your notes are stored' });
    await expect(hint).toContainText(warning);
    await hint.getByRole('button', { name: 'Dismiss' }).click();
    await expect(hint).toHaveCount(0);
    await expect.poll(() => savedInDeviceStore(page, 'webStorageHintDismissed')).toBe(true);
    await page.reload();
    await expect(page.getByText('Welcome 👋')).toBeVisible();
    if (phone) await page.getByLabel('Open sidebar').click();
    await expect(page.getByRole('button', { name: /^Notebook: My notes/ })).toBeVisible();
    await expect(hint).toHaveCount(0);

    // Settings: always, calmly; and the Danger zone at the bottom.
    await page.goto('/settings');
    await expect(page.getByText(warning)).toBeVisible();
    const zone = page.getByRole('heading', { name: 'Danger zone' });
    await zone.scrollIntoViewIfNeeded();
    await expect(zone).toBeVisible();
    await expect(page.getByText('Where your notes are stored')).toBeVisible();
    await expect(page.getByText('Only for developers – changing these files can break your notes.', { exact: false })).toBeVisible();
    await expect(page.getByText(/In this browser’s storage \(IndexedDB: notit, notit-local/)).toBeVisible();
  });
}

// The desktop app (Tauri's global API stubbed; macOS user agent): a window per notebook, the window title, and the
// data folder in the Danger zone.
test.describe('desktop app', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)' });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as any;
      w.__log = [];
      const current = {
        label: 'main',
        setTitle: async (t: string) => void w.__log.push(`title ${t}`),
        onCloseRequested: async () => () => {},
        listen: async () => () => {},
      };
      class WebviewWindow {
        constructor(label: string, opts: { url: string; title: string }) {
          w.__log.push(`window ${label} ${opts.url} ${opts.title}`);
        }
        once(ev: string, h: () => void) {
          if (ev === 'tauri://created') setTimeout(h, 0);
        }
      }
      w.__TAURI__ = {
        event: { listen: () => Promise.resolve(() => {}) },
        core: { invoke: () => new Promise(() => {}) },
        app: { getVersion: () => Promise.resolve('0.0.0'), getIdentifier: () => Promise.resolve('com.maxaussprung.notit') },
        window: { getCurrentWindow: () => current, Window: { getByLabel: async () => null } },
        webviewWindow: { WebviewWindow },
        path: { homeDir: async () => '/Users/me', join: async (...p: string[]) => p.join('/') },
        opener: { revealItemInDir: async (p: string) => void w.__log.push(`reveal ${p}`) },
      };
    });
  });

  test('a notebook opens in its own window; the window is titled with the notebook; Danger zone shows the folder', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openWelcomePage(page);
    await expect.poll(() => page.evaluate(() => (window as any).__log)).toContain('title My notes');
    // Not the web app: no warning about the browser's storage.
    await expect(page.getByRole('note', { name: 'Where your notes are stored' })).toHaveCount(0);

    await openNotebooks(page, false);
    await page.getByRole('button', { name: 'New notebook…' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Work');
    await reloading(page, () => page.getByRole('button', { name: 'Create' }).click());
    await expect(switcher(page, 'Work')).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as any).__log)).toContain('title Work');

    // From Work, open My notes in a new window (Settings → Notebooks); the open notebook has no such button.
    await page.goto('/settings');
    await expect(page.getByRole('group', { name: 'Work, open' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open “Work” in a new window' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Open “My notes” in a new window' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__log)).toContain('window nb-main /?notebook=main My notes');

    await page.goto('/settings');
    await page.getByRole('heading', { name: 'Danger zone' }).scrollIntoViewIfNeeded();
    await expect(page.getByLabel('Data folder')).toHaveText('/Users/me/Library/WebKit/com.maxaussprung.notit');
    await expect(page.getByText(/notit-nb-\w+, notit-nb-\w+-local · shared by all notebooks: notit-images \(images\), notit-notebooks/)).toBeVisible();
    await page.getByRole('button', { name: 'Show in Finder' }).click();
    await expect.poll(() => page.evaluate(() => (window as any).__log)).toContain('reveal /Users/me/Library/WebKit/com.maxaussprung.notit');
  });
});
