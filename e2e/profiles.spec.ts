import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';
import { shotsDir, startSyncServer } from './nodeHelpers.mjs';

// Profiles, like Chrome profiles: Settings → Profile at the top of Settings (this profile's name and colour; in the
// desktop app also the other profiles with Open, Add profile… and Delete this profile…), nothing about profiles in
// the sidebar. On the desktop each window is one profile, titled with its name. Phone and web have one profile.
// With SHOTS_DIR set, screenshots are saved there for review.

const sizes = [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const;

async function shot(page: Page, name: string) {
  const dir = shotsDir();
  if (!dir) return;
  await page.waitForTimeout(500); // dialogs fade in
  await page.screenshot({ path: `${dir}/${name}.png` });
}
/** Phone: the sidebar is a drawer – open it unless it is open already. */
async function openDrawer(page: Page, phone: boolean) {
  if (phone && !(await page.getByRole('dialog', { name: 'Sidebar' }).isVisible())) await page.getByLabel('Open sidebar').click();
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
const section = (page: Page) => page.getByRole('heading', { name: 'Profile', exact: true });

for (const [name, size] of sizes) {
  const phone = name === 'phone';

  test(`${name}: web – one profile: Settings → Profile has its name and colour, nothing more; the sidebar has no profile row`, async ({ page }) => {
    await page.setViewportSize(size);
    await openWelcomePage(page);

    // The sidebar starts with the space switcher, then To-dos; no profile row; their icons and labels line up.
    await openDrawer(page, phone);
    const nav = page.getByRole('navigation', { name: 'Sidebar' });
    await expect(nav.getByRole('button', { name: /^Profile/ })).toHaveCount(0);
    await expect(nav.getByText('My notes', { exact: true })).toHaveCount(0);
    const rows = [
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
    await shot(page, `sidebar-top-${name}`);

    // Settings opens with the profile: its name and colour.
    await page.goto('/settings');
    const headings = await page.getByRole('heading', { level: 2 }).allInnerTexts();
    expect(headings[0]).toBe('Profile');
    expect(headings[1]).toBe('Sync');
    await expect(page.getByText('This profile', { exact: true })).toBeVisible();
    await expect(page.getByText('My notes', { exact: true })).toBeVisible();
    const colours = page.getByRole('radiogroup', { name: 'Profile colour' });
    await expect(colours.getByRole('radio')).toHaveCount(8);
    await expect(colours.getByRole('radio', { name: 'Blue' })).toHaveAttribute('aria-checked', 'true');
    // Web: one profile – no other profiles, no Add, no Delete (also at desktop width).
    await expect(page.getByRole('heading', { name: 'Other profiles' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add profile…' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete this profile…' })).toHaveCount(0);
    await shot(page, `settings-profile-web-${name}`);

    // Rename and colour: kept.
    await page.getByRole('button', { name: 'Rename profile' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Home');
    await page.getByRole('dialog', { name: 'Rename profile' }).getByRole('button', { name: 'Rename', exact: true }).click();
    await expect(page.getByText('Home', { exact: true })).toBeVisible();
    await colours.getByRole('radio', { name: 'Teal' }).click();
    await expect(colours.getByRole('radio', { name: 'Teal' })).toHaveAttribute('aria-checked', 'true');
    await expect.poll(() => savedInDeviceStore(page, 'teal')).toBe(true);
    await page.reload();
    await expect(page.getByText('Home', { exact: true })).toBeVisible();
    await expect(colours.getByRole('radio', { name: 'Teal' })).toHaveAttribute('aria-checked', 'true');
    // Fits the width; the rename button is touch-sized on the phone.
    const rename = (await page.getByRole('button', { name: 'Rename profile' }).boundingBox())!;
    expect(rename.height).toBe(phone ? 44 : 32);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test(`${name}: Settings show where the notes are stored and warn that the browser keeps them`, async ({ page }) => {
    await page.setViewportSize(size);
    await openWelcomePage(page);
    const warning = /Your notes are only stored in this browser\. Clearing browser data – or, in Safari, not opening Notit for 7 days – deletes them\. Turn on sync or make backups\./;

    // Sidebar: once, until dismissed.
    await openDrawer(page, phone);
    const hint = page.getByRole('note', { name: 'Where your notes are stored' });
    await expect(hint).toContainText(warning);
    await hint.getByRole('button', { name: 'Dismiss' }).click();
    await expect(hint).toHaveCount(0);
    await expect.poll(() => savedInDeviceStore(page, 'webStorageHintDismissed')).toBe(true);
    await page.reload();
    await expect(page.getByText('Welcome 👋')).toBeVisible();
    await openDrawer(page, phone);
    await expect(page.getByRole('button', { name: /^To-dos/ })).toBeVisible();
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

// The desktop app (Tauri's global API stubbed; macOS user agent). Every page of the browser context is a window of
// the app: the first one is "main", one opened with ?profile=<id> is that profile's window. The windows that are
// open are kept in localStorage, so every page sees them; each page logs what it asked Tauri to do in __log.
function stubDesktop() {
  const w = window as any;
  w.__log = [];
  const asked = new URLSearchParams(location.search).get('profile');
  if (asked) sessionStorage.setItem('stub-label', `profile-${asked}`);
  const label = sessionStorage.getItem('stub-label') ?? 'main';
  const open = (): string[] => JSON.parse(localStorage.getItem('stub-windows') ?? '[]');
  const setOpen = (l: string[]) => localStorage.setItem('stub-windows', JSON.stringify([...new Set(l)]));
  setOpen([...open(), label]);
  const fake = (l: string) => ({
    label: l,
    unminimize: async () => {},
    show: async () => {},
    setFocus: async () => void w.__log.push(`focus ${l}`),
  });
  const current = {
    ...fake(label),
    setTitle: async (t: string) => {
      w.__log.push(`title ${t}`);
      document.title = t;
    },
    onCloseRequested: async () => () => {},
    listen: async () => () => {},
    destroy: async () => {
      w.__log.push('destroy');
      setOpen(open().filter((x) => x !== label));
    },
  };
  class WebviewWindow {
    constructor(l: string, opts: { url: string; title: string }) {
      w.__log.push(`window ${l} ${opts.url} ${opts.title}`);
      setOpen([...open(), l]);
    }
    once(ev: string, h: () => void) {
      if (ev === 'tauri://created') setTimeout(h, 0);
    }
  }
  w.__TAURI__ = {
    event: { listen: () => Promise.resolve(() => {}) },
    core: { invoke: () => new Promise(() => {}) },
    app: { getVersion: () => Promise.resolve('0.0.0'), getIdentifier: () => Promise.resolve('com.maxaussprung.notit') },
    window: {
      getCurrentWindow: () => current,
      Window: { getByLabel: async (l: string) => (open().includes(l) ? fake(l) : null) },
      getAllWindows: async () => open().map(fake),
    },
    webviewWindow: { WebviewWindow },
    path: { homeDir: async () => '/Users/me', join: async (...p: string[]) => p.join('/') },
    opener: { revealItemInDir: async (p: string) => void w.__log.push(`reveal ${p}`) },
    dialog: { save: async (o: { defaultPath: string }) => `/Users/me/Backups/${o.defaultPath}` },
    fs: { writeFile: async (p: string) => void w.__log.push(`write ${p}`) },
  };
}
const log = (page: Page): Promise<string[]> => page.evaluate(() => (window as any).__log);
/** The window a profile opened in: the page at its URL, with what it logged. */
async function windowFor(context: BrowserContext, opener: Page, profile: string): Promise<{ win: Page; id: string }> {
  let line = '';
  await expect.poll(async () => (line = (await log(opener)).find((l) => l.startsWith('window ') && l.endsWith(` ${profile}`)) ?? '')).not.toBe('');
  const [, , url] = line.split(' ');
  const win = await context.newPage();
  await win.setViewportSize({ width: 1280, height: 800 });
  await win.goto(url);
  await expect(win.getByRole('navigation', { name: 'Sidebar' }).getByText(profile, { exact: true }).first()).toBeVisible(); // its first space, named after it
  return { win, id: new URLSearchParams(url.split('?')[1]).get('profile')! };
}

test.describe('desktop app', () => {
  test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)' });
  test.beforeEach(async ({ context }) => {
    await context.addInitScript(stubDesktop);
  });

  test('Add profile opens it in a new window titled with its name; Open focuses it; rename retitles; delete backs up and closes', async ({ page, context }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    await openWelcomePage(page);
    await expect.poll(() => log(page)).toContain('title My notes');
    // Not the web app: no warning about the browser's storage; no profile row in the sidebar.
    await expect(page.getByRole('note', { name: 'Where your notes are stored' })).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: 'Sidebar' }).getByRole('button', { name: /^Profile/ })).toHaveCount(0);
    await shot(page, 'sidebar-top-desktop-app');

    // Settings → Profile: one profile so far – Add, no Delete (the last profile can't be deleted).
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Other profiles' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Other profiles' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete this profile…' })).toHaveCount(0);

    // Add profile…: name and colour; a name taken is refused.
    await page.getByRole('button', { name: 'Add profile…' }).click();
    const add = page.getByRole('dialog', { name: 'Add profile' });
    await add.getByRole('textbox', { name: 'Name' }).fill('my NOTES');
    await add.getByRole('button', { name: 'Add profile' }).click();
    await expect(add.getByRole('alert')).toHaveText('There’s already a profile called “My notes”.');
    await add.getByRole('textbox', { name: 'Name' }).fill('Work');
    await add.getByRole('radio', { name: 'Orange' }).click();
    await shot(page, 'add-profile-dialog');
    await add.getByRole('button', { name: 'Add profile' }).click();
    await expect(add).toHaveCount(0);
    const { win: work, id: workId } = await windowFor(context, page, 'Work');
    expect(await log(page)).toContain(`window profile-${workId} /?profile=${workId} Work`);
    await expect.poll(() => log(work)).toContain('title Work');
    await expect(work).toHaveTitle('Work');
    // This window stays My notes.
    await expect(page.getByText('My notes', { exact: true })).toBeVisible();

    // The list in My notes: Work with Open; Open again focuses its window instead of a second one.
    const row = page.getByRole('list', { name: 'Other profiles' }).getByRole('listitem', { name: 'Work' });
    await expect(row).toBeVisible();
    await page.getByRole('heading', { name: 'Profile', exact: true }).scrollIntoViewIfNeeded();
    await shot(page, 'settings-profile-desktop-app');
    await row.getByRole('button', { name: 'Open “Work”' }).click();
    await expect.poll(() => log(page)).toContain(`focus profile-${workId}`);
    expect((await log(page)).filter((l) => l.startsWith('window '))).toHaveLength(1);

    // Its own notes: what is written in Work isn't in My notes.
    await addBlock(work);
    await work.keyboard.type('Only in Work');
    await work.keyboard.press('Escape');
    await page.goto('/');
    await expect(page.getByText('Welcome 👋')).toBeVisible();
    await expect(page.getByText('Only in Work')).toHaveCount(0);

    // Rename in Work's window: the title follows.
    await work.goto('/settings');
    await work.getByRole('button', { name: 'Rename profile' }).click();
    await work.getByRole('textbox', { name: 'Name' }).fill('Job');
    await work.getByRole('dialog', { name: 'Rename profile' }).getByRole('button', { name: 'Rename', exact: true }).click();
    await expect.poll(() => log(work)).toContain('title Job');
    await expect(work).toHaveTitle('Job');

    // Delete this profile… in Job's window: asked first, a backup saved like Back up now, then its window closes.
    await work.getByRole('button', { name: 'Delete this profile…' }).click();
    const question = work.getByRole('dialog', { name: 'Delete profile “Job”?' });
    await expect(question).toContainText(/“Job” and (all )?its \d+ pages? will be deleted from this device\. A backup of it is saved first/);
    await question.getByRole('button', { name: 'Delete profile' }).click();
    await expect.poll(() => log(work)).toContain('destroy');
    expect((await log(work)).find((l) => l.startsWith('write '))).toMatch(/^write \/Users\/me\/Backups\/notit-Job-auto-\d{4}-\d\d-\d\d-\d{6}\.zip$/);
    await work.close();

    // My notes is the last one now: no Delete, no other profiles.
    await page.goto('/settings');
    await expect(page.getByRole('list', { name: 'Other profiles' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete this profile…' })).toHaveCount(0);

    // Danger zone: the data folder.
    await page.getByRole('heading', { name: 'Danger zone' }).scrollIntoViewIfNeeded();
    await expect(page.getByLabel('Data folder')).toHaveText('/Users/me/Library/WebKit/com.maxaussprung.notit');
    await expect(page.getByText('notit, notit-local · shared by all profiles: notit-images (images), notit-notebooks (the list of profiles)')).toBeVisible();
    await page.getByRole('button', { name: 'Show in Finder' }).click();
    await expect.poll(() => log(page)).toContain('reveal /Users/me/Library/WebKit/com.maxaussprung.notit');
  });

  test('delete in the only window: another profile opens there', async ({ page, context }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openWelcomePage(page);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Add profile…' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Travel');
    await page.getByRole('dialog', { name: 'Add profile' }).getByRole('button', { name: 'Add profile' }).click();
    const { win } = await windowFor(context, page, 'Travel');
    // My notes' window closed (by the user): Travel's is the only one.
    await page.evaluate(() => localStorage.setItem('stub-windows', JSON.stringify(JSON.parse(localStorage.getItem('stub-windows')!).filter((l: string) => l !== 'main'))));
    await page.close();
    await win.goto('/settings');
    await win.getByRole('button', { name: 'Delete this profile…' }).click();
    const loaded = win.waitForEvent('load');
    await win.getByRole('dialog', { name: 'Delete profile “Travel”?' }).getByRole('button', { name: 'Delete profile' }).click();
    await loaded;
    await expect(win.getByText('Welcome 👋')).toBeVisible();
    await expect.poll(() => log(win)).toContain('title My notes');
    expect(await log(win)).not.toContain('destroy');
  });

  test('two windows: one profile syncs with another device, the other stays offline and sends nothing', async ({ page, context, browser }) => {
    test.setTimeout(180_000);
    const server = await startSyncServer();
    try {
      await page.setViewportSize({ width: 1280, height: 800 });
      await openWelcomePage(page);
      await page.goto('/settings');
      await page.getByRole('button', { name: 'Add profile…' }).click();
      await page.getByRole('textbox', { name: 'Name' }).fill('Offline');
      await page.getByRole('dialog', { name: 'Add profile' }).getByRole('button', { name: 'Add profile' }).click();
      const { win: offline } = await windowFor(context, page, 'Offline');
      const sent: string[] = [];
      offline.on('request', (r) => r.url().startsWith(server.url) && sent.push(r.url()));

      // My notes: sync with a new key.
      await page.getByRole('button', { name: 'Turn on sync' }).click();
      await page.getByRole('radio', { name: 'My own server…' }).click();
      await page.getByRole('textbox', { name: 'Server address' }).fill(server.url);
      await page.getByRole('button', { name: 'Create sync key' }).click();
      await expect(page.getByRole('list', { name: 'Sync key, 24 words' }).getByRole('listitem')).toHaveCount(24);
      const words = (await page.getByRole('list', { name: 'Sync key, 24 words' }).getByRole('listitem').allInnerTexts())
        .map((s) => /(\d+)\s*([a-z]+)/.exec(s)!)
        .sort((a, b) => Number(a[1]) - Number(b[1]))
        .map((m) => m[2]);
      await page.getByRole('checkbox', { name: 'I saved my sync key' }).click();
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(page.getByText('Sync is on for this profile.')).toBeVisible();

      // Another device (untouched): takes the synced profile.
      const other = await browser.newContext();
      const p2 = await other.newPage();
      await openWelcomePage(p2);
      await p2.goto('/settings');
      await p2.getByRole('button', { name: 'Turn on sync' }).click();
      await p2.getByRole('radio', { name: 'My own server…' }).click();
      await p2.getByRole('textbox', { name: 'Server address' }).fill(server.url);
      await p2.getByRole('button', { name: 'I have a sync key' }).click();
      await p2.getByRole('textbox', { name: 'Sync key' }).fill(words.join(' '));
      await p2.getByRole('button', { name: 'Continue' }).click();
      await expect(p2.getByText('Sync is on for this profile.')).toBeVisible({ timeout: 20_000 });

      // Edits both ways, between My notes and the other device.
      await page.goto('/');
      await addBlock(page);
      await page.keyboard.type('From the desktop');
      await page.keyboard.press('Escape');
      await p2.goto('/');
      await expect(p2.getByText('From the desktop')).toBeVisible({ timeout: 20_000 });

      // The offline profile: sync off, nothing from the other window, nothing sent to the server.
      await offline.goto('/settings');
      await expect(offline.getByRole('button', { name: 'Turn on sync' })).toBeVisible();
      await offline.goto('/');
      await expect(offline.getByText('From the desktop')).toHaveCount(0);
      await addBlock(offline);
      await offline.keyboard.type('Stays here');
      await offline.keyboard.press('Escape');
      await offline.waitForTimeout(1500);
      expect(sent).toEqual([]);
      await expect(p2.getByText('Stays here')).toHaveCount(0);
      await other.close();
    } finally {
      server.stop();
    }
  });
});
