import { expect, test, type Page } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';
import { shotsDir, startSyncServer } from './nodeHelpers.mjs';

// Sync with a sync key, against a real sync server (server/index.mjs): Settings → Sync (create a key, enter it on
// another device), "Sync this notebook", New notebook… → From sync, edits both ways, the state in the notebook
// switcher, a full server, deleting a synced notebook and everything on the server. At phone and desktop width.
// With SHOTS_DIR set, screenshots of each step are saved there for review.

const sizes = [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const;

async function shot(page: Page, name: string) {
  const dir = shotsDir();
  if (!dir) return;
  await page.waitForTimeout(600); // dialogs fade in, switches slide
  await page.screenshot({ path: `${dir}/${name}.png` });
}

async function openDrawer(page: Page, phone: boolean) {
  if (phone && !(await page.getByRole('dialog', { name: 'Sidebar' }).isVisible())) await page.getByLabel('Open sidebar').click();
}
/** Opens the notebook dropdown (phone: the sidebar drawer first). */
async function openNotebooks(page: Page, phone: boolean) {
  await openDrawer(page, phone);
  await page.getByRole('button', { name: /^Notebook: .*Switch notebook$/ }).click();
  await expect(page.getByRole('group', { name: 'Notebooks' })).toBeVisible();
}
async function reloading(page: Page, action: () => Promise<unknown>) {
  const loaded = page.waitForEvent('load');
  await action();
  await loaded;
}
/** Whether the device store as saved in IndexedDB mentions `text` (it is saved a moment after a change). */
const savedInDeviceStore = (page: Page, text: string) =>
  page.evaluate(
    (text) =>
      new Promise<boolean>((resolve) => {
        const req = indexedDB.open('notit-notebooks');
        req.onsuccess = () => {
          try {
            const all = req.result.transaction('m').objectStore('m').getAll();
            all.onsuccess = () => {
              resolve(JSON.stringify(all.result).includes(text));
              req.result.close();
            };
          } catch {
            resolve(false);
          }
        };
        req.onerror = () => resolve(false);
      }),
    text,
  );
const blockTexts = (page: Page) =>
  page.evaluate(() => (Object.values((globalThis as any).__notesDev.store.getTable('blocks')) as { text?: string }[]).map((b) => b.text ?? ''));

/** Settings → Turn on sync → "My own server…" at `url`. */
async function chooseOwnServer(page: Page, url: string) {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Turn on sync' }).click();
  await page.getByRole('radio', { name: 'My own server…' }).click();
  await page.getByRole('textbox', { name: 'Server address' }).fill(url);
}

/** The 24 words shown, in order. */
async function shownWords(page: Page): Promise<string[]> {
  const items = await page.getByRole('list', { name: 'Sync key, 24 words' }).getByRole('listitem').allInnerTexts();
  return items
    .map((s) => /(\d+)\s*([a-z]+)/.exec(s)!)
    .sort((a, b) => Number(a[1]) - Number(b[1]))
    .map((m) => m[2]);
}

/** Creates a sync key on `url` (Settings), returns its words. */
async function createKey(page: Page, url: string, name = ''): Promise<string[]> {
  await chooseOwnServer(page, url);
  await page.getByRole('button', { name: 'Create sync key' }).click();
  await expect(page.getByText('Save these 24 words. They are the only way to your synced notes on a new device – nobody can reset them.')).toBeVisible();
  const words = await shownWords(page);
  expect(words).toHaveLength(24);
  await expect(page.getByRole('img', { name: 'QR code of the sync key' })).toBeVisible();
  // Not without ticking "I saved my sync key".
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Save the words first, then tick “I saved my sync key”.')).toBeVisible();
  await page.getByRole('heading', { name: 'Your sync key' }).scrollIntoViewIfNeeded();
  if (name) await shot(page, `03-create-sync-key-${name}`);
  await page.getByRole('checkbox', { name: 'I saved my sync key' }).click();
  if (name === 'phone') {
    await page.getByRole('button', { name: 'Continue' }).scrollIntoViewIfNeeded();
    await shot(page, `03b-create-sync-key-saved-${name}`);
  }
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Sync is on for this device.')).toBeVisible();
  return words;
}

for (const [name, size] of sizes) {
  const phone = name === 'phone';

  test(`${name}: a sync key on two devices – From sync, edits both ways, a notebook that stays local`, async ({ page, browser }) => {
    test.setTimeout(240_000);
    const server = await startSyncServer();
    try {
      await page.setViewportSize(size);
      await openWelcomePage(page);

      // Settings → Sync: off, then the server choice (the official one first).
      await page.goto('/settings');
      await expect(page.getByRole('button', { name: 'Turn on sync' })).toBeVisible();
      await expect(page.getByText(/access key|add-user|User name/)).toHaveCount(0);
      await shot(page, `01-settings-sync-off-${name}`);
      await page.getByRole('button', { name: 'Turn on sync' }).click();
      await expect(page.getByRole('radio', { name: 'Official Notit server (1 GB free)' })).toHaveAttribute('aria-checked', 'true');
      await shot(page, `02-turn-on-sync-server-${name}`);
      await page.getByRole('button', { name: 'Cancel' }).click();

      // Create the key; sync "My notes".
      const words = await createKey(page, server.url, name);
      await expect(page.getByText(/^\d+ (KB|MB) of 1 GB used$/)).toBeVisible();
      const toggle = page.getByRole('switch', { name: 'Sync this notebook (“My notes”)' });
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByText('Synced', { exact: true })).toBeVisible();
      // The state sits on the switch's line, right after the notebook's name.
      const stateBox = (await page.getByText('Synced', { exact: true }).boundingBox())!;
      const nameBox = (await page.getByText('“My notes”', { exact: true }).boundingBox())!;
      if (!phone) expect(stateBox.x).toBeGreaterThan(nameBox.x + nameBox.width);
      expect(stateBox.y).toBeLessThan(nameBox.y + nameBox.height + 24);
      // The switch sits at the right end of its row, after the label and the notebook's name.
      const switchBox = (await toggle.boundingBox())!;
      const column = (await page.getByText(/^Other notebooks: in the notebook menu/).boundingBox())!;
      expect(Math.abs(switchBox.x + switchBox.width - (column.x + column.width))).toBeLessThanOrEqual(1);
      await shot(page, `05-settings-sync-on-${name}`);

      // A second notebook that stays on this device only.
      await page.goto('/');
      await expect(page.getByText('Welcome 👋')).toBeVisible();
      await openNotebooks(page, phone);
      await page.getByRole('button', { name: 'New notebook…' }).click();
      const dialog = page.getByRole('dialog', { name: 'New notebook' });
      await expect(dialog.getByRole('radio', { name: 'Empty notebook' })).toHaveAttribute('aria-checked', 'true');
      await expect(dialog.getByRole('radio', { name: 'From sync' })).toBeVisible();
      await shot(page, `07-new-notebook-${name}`);
      await page.getByRole('textbox', { name: 'Name' }).fill('Private');
      await reloading(page, () => page.getByRole('button', { name: 'Create' }).click());
      await openNotebooks(page, phone);
      await expect(page.getByRole('button', { name: 'Sync this notebook “Private” (Only on this device)' })).toHaveAttribute('aria-pressed', 'false');
      await expect(page.getByRole('button', { name: 'Sync this notebook “My notes” (Syncs when open)' })).toHaveAttribute('aria-pressed', 'true');
      await reloading(page, () => page.getByRole('button', { name: 'Open notebook My notes' }).click());
      await openNotebooks(page, phone);
      await expect(page.getByRole('button', { name: /^Notebook: My notes\. Synced\. Switch notebook$/ })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sync this notebook “My notes” (Synced)' })).toBeVisible();
      await shot(page, `06-notebook-switcher-${name}`);
      await page.keyboard.press('Escape');
      if (phone) await page.getByLabel('Close sidebar').click();

      // The other device: wrong words first – said under the field.
      const other = await browser.newContext();
      const p2 = await other.newPage();
      await p2.setViewportSize(size);
      await openWelcomePage(p2);
      await chooseOwnServer(p2, server.url);
      await p2.getByRole('button', { name: 'I have a sync key' }).click();
      const field = p2.getByRole('textbox', { name: 'Sync key' });
      await field.fill('apple banana');
      await p2.getByRole('button', { name: 'Continue' }).click();
      await expect(p2.getByText('A sync key has 24 words – this has 2.')).toBeVisible();
      await field.fill(words.map((w, i) => (i === 4 ? 'zzzz' : w)).join(' '));
      await p2.getByRole('button', { name: 'Continue' }).click();
      await expect(p2.getByText('“zzzz” isn’t a word of a sync key. Check its spelling.')).toBeVisible();
      await shot(p2, `04-have-a-sync-key-error-${name}`);
      // Numbered, in capitals, on lines: still the key.
      await field.fill(words.map((w, i) => `${i + 1}. ${w.toUpperCase()}`).join('\n'));
      await p2.getByRole('button', { name: 'Continue' }).click();
      await expect(p2.getByText('Sync is on for this device.')).toBeVisible();

      // From sync: "My notes" is offered, "Private" isn't; downloading shows progress, then it opens.
      await p2.goto('/');
      await expect(p2.getByText('Welcome 👋')).toBeVisible();
      await p2.route('**/v1/notebooks/*/segments*', async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      });
      await openNotebooks(p2, phone);
      await p2.getByRole('button', { name: 'New notebook…' }).click();
      await p2.getByRole('radio', { name: 'From sync' }).click();
      await expect(p2.getByRole('button', { name: 'Download My notes' })).toBeVisible();
      await expect(p2.getByRole('button', { name: 'Download Private' })).toHaveCount(0);
      await shot(p2, `08-from-sync-list-${name}`);
      await reloading(p2, async () => {
        await p2.getByRole('button', { name: 'Download My notes' }).click();
        await expect(p2.getByText(/^Downloading “My notes”… \d+ %$/)).toBeVisible();
        await shot(p2, `09-downloading-${name}`);
      });
      await p2.unroute('**/v1/notebooks/*/segments*');
      await expect(p2.getByText('Welcome 👋')).toBeVisible();
      await openDrawer(p2, phone);
      await expect(p2.getByRole('button', { name: /^Notebook: My notes \(2\)\. Synced\. Switch notebook$/ })).toBeVisible({ timeout: 20_000 });
      if (phone) await p2.getByLabel('Close sidebar').click();

      // Edits both ways.
      await addBlock(page);
      await page.keyboard.type('Hello from the first device');
      await page.keyboard.press('Escape');
      await expect.poll(() => blockTexts(p2), { timeout: 20_000 }).toContain('Hello from the first device');
      await addBlock(p2);
      await p2.keyboard.type('Hello from the second device');
      await p2.keyboard.press('Escape');
      await p2.keyboard.press('Escape');
      await expect.poll(() => blockTexts(page), { timeout: 20_000 }).toContain('Hello from the second device');

      // Deleting a synced notebook asks: only here, or everywhere.
      await openNotebooks(p2, phone);
      await p2.getByRole('button', { name: 'Delete notebook “My notes (2)”' }).click();
      const question = p2.getByRole('dialog', { name: 'Delete notebook “My notes (2)”?' });
      await expect(question.getByRole('button', { name: 'Only on this device' })).toBeVisible();
      await expect(question.getByRole('button', { name: 'Everywhere' })).toBeVisible();
      await shot(p2, `10-delete-synced-notebook-${name}`);
      await question.getByRole('button', { name: 'Cancel' }).click();

      // Turning sync off keeps the notebooks.
      await p2.goto('/settings');
      await p2.getByRole('button', { name: 'Turn off sync on this device' }).click();
      await p2.getByRole('dialog', { name: 'Turn off sync on this device?' }).getByRole('button', { name: 'Turn off sync' }).click();
      await expect(p2.getByRole('button', { name: 'Turn on sync' })).toBeVisible();
      await expect.poll(() => savedInDeviceStore(p2, words.join(' '))).toBe(false);
      await p2.goto('/');
      await openNotebooks(p2, phone);
      await expect(p2.getByRole('button', { name: /^Notebook: My notes \(2\)\. Switch notebook$/ })).toBeVisible();
      await other.close();
    } finally {
      server.stop();
    }
  });

  test(`${name}: a full server says so in plain words; everything on the server can be deleted`, async ({ page }) => {
    test.setTimeout(120_000);
    const server = await startSyncServer({ quotaMb: 0.001 });
    try {
      await page.setViewportSize(size);
      await openWelcomePage(page);
      await createKey(page, server.url);
      await page.getByRole('switch', { name: 'Sync this notebook (“My notes”)' }).click();
      await expect(page.getByText('Sync storage is full')).toBeVisible();
      await expect(page.getByRole('alert')).toHaveText('Your 1 KB on this sync server is full. Delete notebooks or images you no longer need.');
      await page.goto('/');
      await openDrawer(page, phone);
      await expect(page.getByRole('button', { name: /^Notebook: My notes\. Sync storage is full\. Switch notebook$/ })).toBeVisible();
      await expect(page.getByText('Your 1 KB on this sync server is full. Delete notebooks or images you no longer need.')).toBeVisible();

      // Delete everything on the server: only after typing "delete".
      await page.goto('/settings');
      await page.getByRole('button', { name: 'Delete everything on the server…' }).click();
      const ask = page.getByRole('dialog', { name: 'Delete everything on the server?' });
      await ask.getByRole('textbox').fill('nope');
      await ask.getByRole('button', { name: 'Delete everything' }).click();
      await expect(ask.getByRole('alert')).toHaveText('Type “delete” to confirm.');
      await ask.getByRole('textbox').fill('delete');
      await ask.getByRole('button', { name: 'Delete everything' }).click();
      await expect(page.getByRole('button', { name: 'Turn on sync' })).toBeVisible();
      await expect(page.getByText('Sync storage is full')).toHaveCount(0);
    } finally {
      server.stop();
    }
  });
}

test('no sync key can be made or entered while the server can’t be reached', async ({ page }) => {
  await chooseOwnServer(page, 'http://127.0.0.1:9'); // nothing listens there
  await page.getByRole('button', { name: 'Create sync key' }).click();
  await expect(page.getByRole('alert')).toHaveText(/^Can’t reach 127\.0\.0\.1:9\. Check your connection/);
  await expect(page.getByRole('heading', { name: 'Your sync key' })).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Sync key, 24 words' })).toHaveCount(0);
  await page.getByRole('button', { name: 'I have a sync key' }).click();
  await expect(page.getByRole('alert')).toHaveText(/^Can’t reach 127\.0\.0\.1:9/);
  await expect(page.getByRole('radio', { name: 'My own server…' })).toBeVisible(); // still choosing the server
  await shot(page, '02b-server-offline-desktop');
});

test('From sync while sync is off says how to turn it on', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWelcomePage(page);
  await openNotebooks(page, false);
  await page.getByRole('button', { name: 'New notebook…' }).click();
  await page.getByRole('radio', { name: 'From sync' }).click();
  await expect(page.getByText('Turn on sync in Settings → Sync to get notebooks from your other devices.')).toBeVisible();
});
