import { expect, test, type Page } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';
import { shotsDir, startSyncServer } from './nodeHelpers.mjs';

// Sync with a sync key, against a real sync server (server/index.mjs): Settings → Sync account (create a key, enter
// it on another device), the notebook list under it (every state, the sync switches, Download, delete from the
// server), stopping a notebook's sync (gone from the server; the other device keeps it quietly), New notebook… →
// From sync, edits both ways, renaming a synced notebook (on every device, also while the server is away), the state
// in the notebook switcher, a full server, deleting a synced notebook and
// everything on the server. At phone and desktop width.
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
/** Settings → Notebooks. */
const list = (page: Page) => page.getByRole('list', { name: 'Notebooks' });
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

/** Settings: turns sync on with the key `words` made on another device. */
async function enterKey(page: Page, url: string, words: string[]) {
  await chooseOwnServer(page, url);
  await page.getByRole('button', { name: 'I have a sync key' }).click();
  await page.getByRole('textbox', { name: 'Sync key' }).fill(words.join(' '));
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Sync is on for this device.')).toBeVisible();
}

for (const [name, size] of sizes) {
  const phone = name === 'phone';

  test(`${name}: a sync key on two devices – the notebook list, Download, edits both ways, stop syncing`, async ({ page, browser }) => {
    test.setTimeout(300_000);
    const server = await startSyncServer();
    try {
      await page.setViewportSize(size);
      await openWelcomePage(page);

      // Settings → Sync account: off, the notebook list under it (no sync switches), then the server choice.
      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: 'Sync account' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Turn on sync' })).toBeVisible();
      await expect(page.getByText(/access key|add-user|User name/)).toHaveCount(0);
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toBeVisible();
      await expect(list(page).getByRole('switch')).toHaveCount(0);
      await shot(page, `01-settings-sync-off-${name}`);
      await page.getByRole('button', { name: 'Turn on sync' }).click();
      await expect(page.getByRole('radio', { name: 'Official Notit server (1 GB free)' })).toHaveAttribute('aria-checked', 'true');
      await shot(page, `02-turn-on-sync-server-${name}`);
      await page.getByRole('button', { name: 'Cancel' }).click();

      // Create the key; sync "My notes" with its switch at the end of its row.
      const words = await createKey(page, server.url, name);
      await expect(page.getByText(/^\d+ (KB|MB) of 1 GB used$/)).toBeVisible();
      const mine = list(page).getByRole('group', { name: 'My notes, open' });
      await expect(mine).toContainText('Only on this device');
      const toggle = page.getByRole('switch', { name: 'Sync “My notes”' });
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect(mine.getByText('Synced', { exact: true })).toBeVisible();
      // The state sits after the name (under it when narrow); the switch at the right end of the row.
      const stateBox = (await mine.getByText('Synced', { exact: true }).boundingBox())!;
      const nameBox = (await mine.getByText('My notes', { exact: true }).boundingBox())!;
      if (!phone) expect(stateBox.x).toBeGreaterThan(nameBox.x + nameBox.width);
      expect(stateBox.y).toBeLessThan(nameBox.y + nameBox.height + 24);
      const switchBox = (await toggle.boundingBox())!;
      const listBox = (await list(page).boundingBox())!;
      expect(listBox.x + listBox.width - (switchBox.x + switchBox.width)).toBeLessThanOrEqual(16);
      expect(switchBox.x).toBeGreaterThan(nameBox.x + nameBox.width);

      // A second notebook that stays on this device only, made from the list's "New notebook…".
      await page.getByRole('button', { name: 'New notebook…' }).click();
      const dialog = page.getByRole('dialog', { name: 'New notebook' });
      await expect(dialog.getByRole('radio', { name: 'Empty notebook' })).toHaveAttribute('aria-checked', 'true');
      await expect(dialog.getByRole('radio', { name: 'From sync' })).toBeVisible();
      await shot(page, `07-new-notebook-${name}`);
      await page.getByRole('textbox', { name: 'Name' }).fill('Private');
      await reloading(page, () => page.getByRole('button', { name: 'Create' }).click());
      await page.goto('/settings');
      await expect(list(page).getByRole('group', { name: 'Private, open' })).toContainText('Only on this device');
      await expect(list(page).getByRole('group', { name: 'My notes', exact: true })).toContainText('Syncs when open');
      await page.goto('/');
      await openNotebooks(page, phone);
      // The switcher: a small state icon for the synced one, no buttons on its rows.
      await expect(page.getByRole('button', { name: 'Open notebook My notes (Syncs when open)' })).toBeVisible();
      await expect(page.getByRole('button', { name: /^Sync this notebook/ })).toHaveCount(0);
      await reloading(page, () => page.getByRole('button', { name: 'Open notebook My notes (Syncs when open)' }).click());
      await openNotebooks(page, phone);
      await expect(page.getByRole('button', { name: /^Notebook: My notes\. Synced\. Switch notebook$/ })).toBeVisible();
      await expect(page.getByRole('button', { name: 'My notes, open (Synced)' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Open notebook Private', exact: true })).toBeVisible();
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

      // The list: "My notes" from the server is offered ("Private" isn't); Download shows progress and stays here.
      const remote = list(p2).getByRole('group', { name: 'My notes, not on this device' });
      await expect(remote).toContainText('Not on this device');
      await expect(list(p2).getByRole('group', { name: /^Private/ })).toHaveCount(0);
      await expect(list(p2).getByRole('group', { name: 'My notes, open' })).toContainText('Only on this device');
      await remote.scrollIntoViewIfNeeded();
      await shot(p2, `08-settings-server-notebook-${name}`);
      await p2.route('**/v1/notebooks/*/segments*', async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      });
      await remote.getByRole('button', { name: 'Download “My notes”' }).click();
      await expect(remote.getByText(/^Downloading… \d+ %$/)).toBeVisible();
      await shot(p2, `09-downloading-${name}`);
      await expect(p2.getByText('“My notes 2” is on this device now.')).toBeVisible({ timeout: 20_000 });
      await p2.unroute('**/v1/notebooks/*/segments*');
      await expect(list(p2).getByRole('group', { name: 'My notes 2', exact: true })).toContainText('Syncs when open');
      await expect(list(p2).getByRole('group', { name: /not on this device$/ })).toHaveCount(0);

      // Rename this device's own "My notes" in the list, then sync it: the first device sees it on the server.
      await list(p2).getByRole('button', { name: 'Rename notebook “My notes”' }).click();
      await p2.getByRole('textbox', { name: 'Name' }).fill('Phone');
      await p2.getByRole('dialog', { name: 'Rename notebook' }).getByRole('button', { name: 'Rename', exact: true }).click();
      await p2.getByRole('switch', { name: 'Sync “Phone”' }).click();
      await expect(list(p2).getByRole('group', { name: 'Phone, open' })).toContainText('Synced');
      // The name is free here now: the downloaded copy has the server's name again.
      await expect(list(p2).getByRole('group', { name: 'My notes', exact: true })).toContainText('Syncs when open');

      // Open the downloaded one.
      await p2.goto('/');
      await expect(p2.getByText('Welcome 👋')).toBeVisible();
      await openNotebooks(p2, phone);
      await reloading(p2, () => p2.getByRole('button', { name: /^Open notebook My notes( \(|$)/ }).click());
      await expect(p2.getByText('Welcome 👋')).toBeVisible();
      await openDrawer(p2, phone);
      await expect(p2.getByRole('button', { name: /^Notebook: My notes\. Synced\. Switch notebook$/ })).toBeVisible({ timeout: 20_000 });
      if (phone) await p2.getByLabel('Close sidebar').click();

      // Edits both ways, typed key by key.
      await expect(page.getByText('Welcome 👋')).toBeVisible();
      await addBlock(page);
      await page.keyboard.type('Hello from the first device');
      await page.keyboard.press('Escape');
      await expect.poll(() => blockTexts(p2), { timeout: 20_000 }).toContain('Hello from the first device');
      await addBlock(p2);
      await p2.keyboard.type('Hello from the second device');
      await p2.keyboard.press('Escape');
      await p2.keyboard.press('Escape');
      await expect.poll(() => blockTexts(page), { timeout: 20_000 }).toContain('Hello from the second device');

      // Every state in the lists: here Synced, Only on this device and Not on this device; there Synced and
      // Syncs when open.
      await page.goto('/settings');
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Synced');
      await expect(list(page).getByRole('group', { name: 'Private', exact: true })).toContainText('Only on this device');
      await expect(list(page).getByRole('group', { name: 'Phone, not on this device' })).toBeVisible();
      await list(page).scrollIntoViewIfNeeded();
      await shot(page, `05-settings-sync-on-notebooks-${name}`);
      await p2.goto('/settings');
      await expect(list(p2).getByRole('group', { name: 'My notes, open' })).toContainText('Synced');
      await expect(list(p2).getByRole('group', { name: 'Phone', exact: true })).toContainText('Syncs when open');
      await list(p2).scrollIntoViewIfNeeded();
      await shot(p2, `05b-settings-sync-on-other-device-${name}`);

      // The trash deletes a synced notebook from this device only: one plain question (no "Everywhere"), a backup
      // first, then it is "Not on this device" here – still on the server, and the first device keeps syncing it.
      await list(p2).getByRole('button', { name: 'Delete notebook “My notes”' }).click();
      const question = p2.getByRole('dialog', { name: 'Delete notebook “My notes”?' });
      await expect(question).toContainText(
        /^.*“My notes” and all its \d+ pages will be deleted from this device\. A backup of it is saved first, so you can import it again later\. It stays on the sync server and on your other devices, and you can download it here again\./,
      );
      await expect(question.getByRole('button')).toHaveText(['Cancel', 'Delete notebook']);
      await expect(p2.getByRole('button', { name: 'Everywhere' })).toHaveCount(0);
      await shot(p2, `10-delete-synced-notebook-${name}`);
      const backup = p2.waitForEvent('download');
      await reloading(p2, () => question.getByRole('button', { name: 'Delete notebook' }).click());
      expect((await backup).suggestedFilename()).toMatch(/^notit-My-notes-before-delete-/);
      await p2.goto('/settings');
      await expect(list(p2).getByRole('group', { name: 'Phone, open' })).toContainText('Synced');
      const away = list(p2).getByRole('group', { name: 'My notes, not on this device' });
      await expect(away).toContainText('Not on this device');
      await expect(away.getByRole('button', { name: 'Download “My notes”' })).toBeVisible();
      await expect(away.getByRole('button', { name: 'Delete “My notes” from the server' })).toBeVisible();
      await expect(list(p2).getByRole('group', { name: /^My notes(, open)?$/ })).toHaveCount(0);
      await away.scrollIntoViewIfNeeded();
      await shot(p2, `10b-deleted-here-not-on-this-device-${name}`);
      await p2.reload();
      await expect(list(p2).getByRole('group', { name: 'My notes, not on this device' })).toBeVisible();
      await expect(list(p2).getByRole('group', { name: /^My notes(, open)?$/ })).toHaveCount(0);

      // Meanwhile the first device keeps syncing it.
      await page.goto('/');
      await addBlock(page);
      await page.keyboard.insertText('Written while the phone had none');
      await page.keyboard.press('Escape');
      await page.goto('/settings');
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Synced', { timeout: 20_000 });
      await expect(page.getByRole('alert')).toHaveCount(0);

      // Download brings it back with its notes, the new one too, syncing again.
      await list(p2).getByRole('button', { name: 'Download “My notes”' }).click();
      await expect(p2.getByText('“My notes” is on this device now.')).toBeVisible({ timeout: 20_000 });
      await p2.goto('/');
      await openNotebooks(p2, phone);
      await reloading(p2, () => p2.getByRole('button', { name: /^Open notebook My notes/ }).click());
      await expect.poll(() => blockTexts(p2), { timeout: 20_000 }).toEqual(
        expect.arrayContaining(['Hello from the first device', 'Hello from the second device', 'Written while the phone had none']),
      );
      await openDrawer(p2, phone);
      await expect(p2.getByRole('button', { name: /^Notebook: My notes\. Synced\. Switch notebook$/ })).toBeVisible({ timeout: 20_000 });
      if (phone) await p2.getByLabel('Close sidebar').click();
      await expect(p2.getByText('Hello from the first device')).toBeVisible();

      // Stop syncing "My notes" on the first device: asked first, then it is removed from the server.
      await page.goto('/settings');
      await page.getByRole('switch', { name: 'Sync “My notes”' }).click();
      const stop = page.getByRole('dialog', { name: 'Stop syncing “My notes”?' });
      await expect(stop).toContainText(
        'It is removed from the sync server. This device and your other devices keep their copy, but those copies stop syncing.',
      );
      await shot(page, `11-stop-syncing-${name}`);
      await stop.getByRole('button', { name: 'Cancel' }).click();
      await expect(page.getByRole('switch', { name: 'Sync “My notes”' })).toHaveAttribute('aria-checked', 'true');
      await page.getByRole('switch', { name: 'Sync “My notes”' }).click();
      await stop.getByRole('button', { name: 'Stop syncing' }).click();
      await expect(page.getByRole('switch', { name: 'Sync “My notes”' })).toHaveAttribute('aria-checked', 'false');
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Only on this device');

      // The other device, with it open: quietly only on that device now – notes kept, no error.
      await openDrawer(p2, phone);
      await expect(p2.getByRole('button', { name: /^Notebook: My notes\. Switch notebook$/ })).toBeVisible({ timeout: 20_000 });
      await expect(p2.getByText('Hello from the second device')).toBeVisible();
      await expect(p2.getByRole('alert')).toHaveCount(0);
      if (phone) await p2.getByLabel('Close sidebar').click();
      await p2.goto('/settings');
      await expect(list(p2).getByRole('group', { name: 'My notes, open' })).toContainText('Only on this device');
      await expect(p2.getByRole('switch', { name: 'Sync “My notes”' })).toHaveAttribute('aria-checked', 'false');
      await expect(list(p2).getByRole('group', { name: /not on this device$/ })).toHaveCount(0);
      await expect(p2.getByRole('alert')).toHaveCount(0);
      await list(p2).scrollIntoViewIfNeeded();
      await shot(p2, `12-stopped-on-other-device-${name}`);

      // On again: uploaded as a new server notebook – the other device sees it as one to download.
      await page.getByRole('switch', { name: 'Sync “My notes”' }).click();
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Synced');
      await p2.reload();
      await expect(list(p2).getByRole('group', { name: 'My notes, not on this device' })).toBeVisible();

      // Delete a server notebook from the list: asked first, gone from the server, the other device keeps its copy.
      await list(p2).getByRole('button', { name: 'Delete “My notes” from the server' }).click();
      const delRemote = p2.getByRole('dialog', { name: 'Delete “My notes” from the server?' });
      await expect(delRemote).toContainText('“My notes” is deleted from the sync server for good. Your other devices keep their copy, but it stops syncing.');
      await delRemote.getByRole('button', { name: 'Delete from server' }).click();
      await expect(p2.getByText('“My notes” was deleted from the server.')).toBeVisible();
      await expect(list(p2).getByRole('group', { name: /not on this device$/ })).toHaveCount(0);
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Only on this device', { timeout: 20_000 });

      // Turning sync off keeps the notebooks.
      await p2.getByRole('button', { name: 'Turn off sync on this device' }).click();
      await p2.getByRole('dialog', { name: 'Turn off sync on this device?' }).getByRole('button', { name: 'Turn off sync' }).click();
      await expect(p2.getByRole('button', { name: 'Turn on sync' })).toBeVisible();
      await expect(list(p2).getByRole('group', { name: 'My notes, open' })).toBeVisible();
      await expect(list(p2).getByRole('group', { name: 'Phone', exact: true })).toBeVisible();
      await expect(list(p2).getByRole('switch')).toHaveCount(0);
      await expect.poll(() => savedInDeviceStore(p2, words.join(' '))).toBe(false);
      await other.close();
    } finally {
      server.stop();
    }
  });

  test(`${name}: renaming a synced notebook renames it on every device, also while the server is away`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const server = await startSyncServer();
    try {
      await page.setViewportSize(size);
      await openWelcomePage(page);
      const words = await createKey(page, server.url);
      await page.getByRole('switch', { name: 'Sync “My notes”' }).click();
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Synced');

      // The other device, same key: downloads it ("My notes 2" there) and keeps it open.
      const other = await browser.newContext();
      const p2 = await other.newPage();
      await p2.setViewportSize(size);
      await openWelcomePage(p2);
      await chooseOwnServer(p2, server.url);
      await p2.getByRole('button', { name: 'I have a sync key' }).click();
      await p2.getByRole('textbox', { name: 'Sync key' }).fill(words.join(' '));
      await p2.getByRole('button', { name: 'Continue' }).click();
      await expect(p2.getByText('Sync is on for this device.')).toBeVisible();
      await list(p2).getByRole('button', { name: 'Download “My notes”' }).click();
      await expect(p2.getByText('“My notes 2” is on this device now.')).toBeVisible({ timeout: 20_000 });
      await p2.goto('/');
      await openNotebooks(p2, phone);
      await reloading(p2, () => p2.getByRole('button', { name: /^Open notebook My notes 2/ }).click());
      await openDrawer(p2, phone);
      const switcher = (n: string) => p2.getByRole('button', { name: `Notebook: ${n}. Synced. Switch notebook` });
      await expect(switcher('My notes 2')).toBeVisible({ timeout: 20_000 });

      // Renamed on the first device: no question where – the dialog closes, and the other device shows the name.
      const rename = async (from: string, to: string) => {
        await list(page).getByRole('button', { name: `Rename notebook “${from}”` }).click();
        await page.getByRole('textbox', { name: 'Name' }).fill(to);
        await page.getByRole('dialog', { name: 'Rename notebook' }).getByRole('button', { name: 'Rename', exact: true }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByRole('button', { name: /^(Everywhere|Only on this device)$/ })).toHaveCount(0);
        await expect(page.getByText('Rename it on the server too?')).toHaveCount(0);
        await expect(list(page).getByRole('group', { name: `${to}, open` })).toBeVisible();
      };
      await rename('My notes', 'Diary');
      await shot(page, `13-renamed-synced-notebook-${name}`);
      await expect(switcher('Diary')).toBeVisible({ timeout: 20_000 });

      // The server away: renamed here all the same, without an error, and kept over a reload…
      await server.pause();
      await rename('Diary', 'Journal');
      await page.waitForTimeout(1000);
      await expect(page.locator('[aria-live="polite"]').filter({ hasText: /Can’t reach|didn’t work|couldn’t/ })).toHaveCount(0);
      await expect(switcher('Diary')).toBeVisible();
      await expect.poll(() => savedInDeviceStore(page, 'Journal')).toBe(true);
      await page.reload();
      await expect(list(page).getByRole('group', { name: 'Journal, open' })).toBeVisible();
      await shot(page, `14-renamed-while-server-away-${name}`);

      // …and the other device gets it once the server is back.
      await server.resume();
      await expect(switcher('Journal')).toBeVisible({ timeout: 60_000 });
      await expect(list(page).getByRole('group', { name: 'Journal, open' })).toContainText('Synced', { timeout: 60_000 });
      await other.close();
    } finally {
      server.stop();
    }
  });

  test(`${name}: unique names – a name the sync account has gets the next free one, a rename to it is refused`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const server = await startSyncServer();
    try {
      // The first device syncs its "My notes", with a note in it.
      await page.setViewportSize(size);
      await openWelcomePage(page);
      const words = await createKey(page, server.url);
      await page.getByRole('switch', { name: 'Sync “My notes”' }).click();
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Synced');
      await page.goto('/');
      await expect(page.getByText('Welcome 👋')).toBeVisible();
      await addBlock(page);
      await page.keyboard.type('Written on the first device');
      await page.keyboard.press('Escape');
      await page.goto('/settings');
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Synced', { timeout: 20_000 });

      // The second device has its own "My notes" and turns sync on for it: it becomes "My notes 2", here and there.
      const other = await browser.newContext();
      const p2 = await other.newPage();
      await p2.setViewportSize(size);
      await openWelcomePage(p2);
      await enterKey(p2, server.url, words);
      await expect(list(p2).getByRole('group', { name: 'My notes, not on this device' })).toBeVisible();
      await p2.getByRole('switch', { name: 'Sync “My notes”' }).click();
      const note = p2.getByText('“My notes” is called “My notes 2” now – that name was already taken in your sync account.');
      await expect(note).toBeVisible();
      await expect(list(p2).getByRole('group', { name: 'My notes 2, open' })).toContainText('Synced');
      await note.scrollIntoViewIfNeeded();
      await shot(p2, `unique-names-01-turned-on-clash-note-${name}`);

      // It downloads the first device's "My notes" – no number needed – and shows its note.
      await list(p2).getByRole('button', { name: 'Download “My notes”' }).click();
      await expect(p2.getByText('“My notes” is on this device now.')).toBeVisible({ timeout: 20_000 });
      await expect(list(p2).getByRole('group', { name: 'My notes', exact: true })).toContainText('Syncs when open');
      await p2.goto('/');
      await openNotebooks(p2, phone);
      await reloading(p2, () => p2.getByRole('button', { name: /^Open notebook My notes \(/ }).click());
      await expect(p2.getByText('Written on the first device')).toBeVisible({ timeout: 20_000 });
      await shot(p2, `unique-names-02-downloaded-note-${name}`);

      // The first device sees "My notes 2" on the server.
      await page.reload();
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Synced');
      await expect(list(page).getByRole('group', { name: 'My notes 2, not on this device' })).toBeVisible();

      // Renaming to a name the account has (on the server only, any case) is refused; the dialog stays open.
      await list(page).getByRole('button', { name: 'Rename notebook “My notes”' }).click();
      const dialog = page.getByRole('dialog', { name: 'Rename notebook' });
      await page.getByRole('textbox', { name: 'Name' }).fill('my NOTES 2');
      await dialog.getByRole('button', { name: 'Rename', exact: true }).click();
      await expect(dialog.getByText('There’s already a notebook called “My notes 2”.')).toBeVisible();
      await expect(dialog).toBeVisible();
      await shot(page, `unique-names-03-rename-refused-${name}`);
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toBeVisible();
      await expect(list(page).getByRole('group', { name: 'My notes 2, not on this device' })).toBeVisible();
      await other.close();
    } finally {
      server.stop();
    }
  });

  test(`${name}: unique names – an account with a name twice is fixed on both devices, once`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const server = await startSyncServer();
    try {
      await page.setViewportSize(size);
      await openWelcomePage(page);
      const words = await createKey(page, server.url);
      await page.getByRole('switch', { name: 'Sync “My notes”' }).click();
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Synced');

      const other = await browser.newContext();
      const p2 = await other.newPage();
      await p2.setViewportSize(size);
      await openWelcomePage(p2);
      await enterKey(p2, server.url, words);
      await expect(list(p2).getByRole('group', { name: 'My notes, not on this device' })).toBeVisible();

      // Every rename or creation of a notebook on the server, from either device.
      const puts: string[] = [];
      for (const p of [page, p2]) {
        p.on('request', (r) => {
          if (r.method() === 'PUT' && /\/v1\/notebooks\/[0-9a-f]{32}$/.test(r.url())) puts.push(r.url());
        });
      }

      // Both turned sync on at once: the second device read the list before the first one's notebook was on it, so
      // the account has "My notes" twice.
      await p2.route('**/v1/notebooks', async (route) => route.fulfill({ response: await route.fetch(), json: { notebooks: [] } }), { times: 1 });
      await p2.getByRole('switch', { name: 'Sync “My notes”' }).click();

      // Both devices see it and fix it the same way: the later one is "My notes 2" everywhere.
      await expect(list(p2).getByRole('group', { name: 'My notes 2, open' })).toContainText('Synced', { timeout: 20_000 });
      await expect(list(p2).getByRole('group', { name: 'My notes, not on this device' })).toBeVisible();
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toContainText('Synced');
      await page.reload();
      await expect(list(page).getByRole('group', { name: 'My notes 2, not on this device' })).toBeVisible({ timeout: 20_000 });
      await p2.goto('/');
      await openDrawer(p2, phone);
      await expect(p2.getByRole('button', { name: /^Notebook: My notes 2\. Synced\. Switch notebook$/ })).toBeVisible({ timeout: 20_000 });
      await shot(p2, `unique-names-04-duplicates-fixed-${name}`);

      // No back and forth: the second device's notebook went up once and was renamed at most once per device, and
      // nothing more is sent afterwards.
      const ids = new Set(puts.map((u) => u.split('/').at(-1)));
      expect(ids.size).toBe(1);
      expect(puts.length).toBeLessThanOrEqual(3);
      const settled = puts.length;
      await page.waitForTimeout(3000);
      await p2.reload();
      await page.reload();
      await expect(list(page).getByRole('group', { name: 'My notes 2, not on this device' })).toBeVisible();
      await expect(list(page).getByRole('group', { name: 'My notes, open' })).toBeVisible();
      await page.waitForTimeout(2000);
      expect(puts.length).toBe(settled);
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
      await page.getByRole('switch', { name: 'Sync “My notes”' }).click();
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
  await expect(page.getByText('Turn on sync in Settings → Sync account to get notebooks from your other devices.')).toBeVisible();
});
