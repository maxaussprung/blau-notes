import { expect, test, type Page } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';
import { shotsDir, startSyncServer } from './nodeHelpers.mjs';

// Sync of a profile with a sync key, against a real sync server (server/index.mjs): Settings → Sync (create a key –
// this profile goes up; enter it on another device – the synced profile is taken silently when the profile there is
// untouched, after a question and a backup when it has pages of its own; Cancel keeps them), edits both ways, the
// state in the sidebar's Settings row, Show sync key, Turn off sync, a full server and deleting everything on the
// server. At phone and desktop width.
// With SHOTS_DIR set, screenshots of each step are saved there for review.

const sizes = [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', { width: 390, height: 844 }],
] as const;

async function shot(page: Page, name: string) {
  const dir = shotsDir();
  if (!dir) return;
  await page.waitForTimeout(600); // dialogs fade in
  await page.screenshot({ path: `${dir}/${name}.png` });
}

async function openDrawer(page: Page, phone: boolean) {
  if (phone && !(await page.getByRole('dialog', { name: 'Sidebar' }).isVisible())) await page.getByLabel('Open sidebar').click();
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

/** Creates a sync key on `url` (Settings) for the open profile, returns its words. */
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
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('Sync is on for this profile.')).toBeVisible();
  return words;
}

/** Settings: "I have a sync key" with `words`, up to Continue. */
async function enterKey(page: Page, url: string, words: string[]) {
  await chooseOwnServer(page, url);
  await page.getByRole('button', { name: 'I have a sync key' }).click();
  await page.getByRole('textbox', { name: 'Sync key' }).fill(words.join(' '));
  await page.getByRole('button', { name: 'Continue' }).click();
}

for (const [name, size] of sizes) {
  const phone = name === 'phone';

  test(`${name}: a sync key on two devices – this profile goes up, the other device takes it, edits both ways, turn off`, async ({ page, browser }) => {
    test.setTimeout(240_000);
    const server = await startSyncServer();
    try {
      await page.setViewportSize(size);
      await openWelcomePage(page);
      await addBlock(page);
      await page.keyboard.type('Written before sync');
      await page.keyboard.press('Escape');

      // Settings → Sync: off, then the server choice.
      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: 'Sync', exact: true })).toBeVisible();
      await expect(page.getByText(/Keep this profile in sync across your devices\./)).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Sync account' })).toHaveCount(0);
      await expect(page.getByRole('switch', { name: /^Sync / })).toHaveCount(0); // no per-profile sync switch
      await shot(page, `01-settings-sync-off-${name}`);
      await page.getByRole('button', { name: 'Turn on sync' }).click();
      await expect(page.getByRole('radio', { name: 'Official Notit server (1 GB free)' })).toHaveAttribute('aria-checked', 'true');
      await shot(page, `02-turn-on-sync-server-${name}`);
      await page.getByRole('button', { name: 'Cancel' }).click();

      // Create the key: this profile goes up and syncs.
      const words = await createKey(page, server.url, name);
      await expect(page.getByText('Synced', { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText(/^\d+(\.\d)? (KB|MB) of 1 GB used$/)).toBeVisible();
      await shot(page, `05-settings-sync-on-${name}`);
      // The sidebar's Settings row shows the state.
      await page.goto('/');
      await openDrawer(page, phone);
      await expect(page.getByRole('button', { name: 'Settings. Synced' })).toBeVisible();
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
      // Numbered, in capitals, on lines: still the key. Its profile is untouched: the synced one replaces it, no question.
      await field.fill(words.map((w, i) => `${i + 1}. ${w.toUpperCase()}`).join('\n'));
      await p2.getByRole('button', { name: 'Continue' }).click();
      await expect(p2.getByText('Sync is on for this profile.')).toBeVisible({ timeout: 20_000 });
      await expect(p2.getByRole('dialog')).toHaveCount(0);
      await expect(p2.getByText('Synced', { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => blockTexts(p2), { timeout: 20_000 }).toContain('Written before sync');

      // Edits both ways, typed key by key.
      await p2.goto('/');
      await expect(p2.getByText('Written before sync')).toBeVisible();
      await addBlock(page);
      await page.keyboard.type('Hello from the first device');
      await page.keyboard.press('Escape');
      await expect.poll(() => blockTexts(p2), { timeout: 20_000 }).toContain('Hello from the first device');
      await addBlock(p2);
      await p2.keyboard.type('Hello from the second device');
      await p2.keyboard.press('Escape');
      await p2.keyboard.press('Escape');
      await expect.poll(() => blockTexts(page), { timeout: 20_000 }).toContain('Hello from the second device');

      // Show sync key: after a question.
      await p2.goto('/settings');
      await p2.getByRole('button', { name: 'Show sync key' }).click();
      await p2.getByRole('dialog', { name: 'Show your sync key?' }).getByRole('button', { name: 'Show sync key' }).click();
      expect(await shownWords(p2)).toEqual(words);
      await p2.getByRole('button', { name: 'Hide sync key' }).click();

      // Turn off sync: the notes stay, the key is gone from the device.
      await p2.getByRole('button', { name: 'Turn off sync for this profile' }).click();
      const off = p2.getByRole('dialog', { name: 'Turn off sync for this profile?' });
      await expect(off).toContainText('This profile stays on this device as it is; it just stops syncing.');
      await shot(p2, `11-turn-off-sync-${name}`);
      await off.getByRole('button', { name: 'Turn off sync' }).click();
      await expect(p2.getByRole('button', { name: 'Turn on sync' })).toBeVisible();
      await expect.poll(() => savedInDeviceStore(p2, words.join(' '))).toBe(false);
      await p2.goto('/');
      await expect(p2.getByText('Hello from the first device')).toBeVisible();
      // …and nothing more arrives.
      await addBlock(page);
      await page.keyboard.type('After the other turned off');
      await page.keyboard.press('Escape');
      await p2.waitForTimeout(2000);
      expect(await blockTexts(p2)).not.toContain('After the other turned off');
      await other.close();
    } finally {
      server.stop();
    }
  });

  test(`${name}: I have a sync key in a profile with pages – asked first; Cancel keeps them, Replace backs up and takes the synced profile`, async ({ page, browser }) => {
    test.setTimeout(180_000);
    const server = await startSyncServer();
    try {
      // The first device makes the key.
      const first = await browser.newContext();
      const p1 = await first.newPage();
      await p1.setViewportSize(size);
      await openWelcomePage(p1);
      await addBlock(p1);
      await p1.keyboard.type('From the synced profile');
      await p1.keyboard.press('Escape');
      const words = await createKey(p1, server.url);
      await expect(p1.getByText('Synced', { exact: true })).toBeVisible({ timeout: 20_000 });

      // This device has pages of its own.
      await page.setViewportSize(size);
      await openWelcomePage(page);
      await addBlock(page);
      await page.keyboard.type('Mine, not synced');
      await page.keyboard.press('Escape');
      await enterKey(page, server.url, words);
      const ask = page.getByRole('dialog', { name: 'Use the synced profile?' });
      await expect(ask).toContainText('This profile already has pages. Replace them with the synced profile? A backup is saved first.');
      await expect(ask.getByRole('button')).toHaveText(['Cancel', 'Replace']);
      await shot(page, `06-replace-question-${name}`);

      // Cancel: nothing changed, sync stays off.
      await ask.getByRole('button', { name: 'Cancel' }).click();
      await expect(ask).toHaveCount(0);
      await page.goto('/settings');
      await expect(page.getByRole('button', { name: 'Turn on sync' })).toBeVisible();
      await page.goto('/');
      await expect(page.getByText('Mine, not synced')).toBeVisible();

      // Replace: a backup first (a download in the browser), then the synced profile, syncing.
      await enterKey(page, server.url, words);
      const backup = page.waitForEvent('download');
      const loaded = page.waitForEvent('load');
      await ask.getByRole('button', { name: 'Replace' }).click();
      expect((await backup).suggestedFilename()).toMatch(/^notit-My-notes-auto-\d{4}-\d\d-\d\d-\d{6}\.zip$/);
      await loaded;
      await expect(page.getByText('Sync is on for this profile.')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByText('Synced', { exact: true })).toBeVisible({ timeout: 20_000 });
      await page.goto('/');
      await expect(page.getByText('From the synced profile')).toBeVisible();
      await expect(page.getByText('Mine, not synced')).toHaveCount(0);
      // Its old pages never reach the server: the first device doesn't get them.
      await p1.waitForTimeout(1500);
      expect(await blockTexts(p1)).not.toContain('Mine, not synced');
      await first.close();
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
      await expect(page.getByText('Sync storage is full')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByRole('alert')).toHaveText('Your 1 KB on this sync server is full. Delete images or profiles you no longer need.');
      await page.goto('/');
      await openDrawer(page, phone);
      await expect(page.getByRole('button', { name: 'Settings. Sync storage is full' })).toBeVisible();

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
      await page.goto('/');
      await expect(page.getByText('Welcome 👋')).toBeVisible(); // the notes stay here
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
