import { expect, type Page, test } from '@playwright/test';
import { addBlock, openWelcomePage } from './helpers';
import { sha256OfBase64, sizeOfBase64, startSyncServer, tempFile } from './nodeHelpers.mjs';

// Images keep their original quality (src/data/imageRefs.ts): a picked file is stored unchanged outside the notes
// (IndexedDB `notit-images`), shown from an object URL, carried by backups and synced as a separate file.

/** A picture file on disk (for the file picker), its SHA-256 and size. */
type Img = { name: string; path: string; sha: string; size: number; width: number; height: number };
const img = (name: string, b64: string, width: number, height: number): Img => ({
  name, path: tempFile(name, b64), sha: sha256OfBase64(b64), size: sizeOfBase64(b64), width, height,
});

/** A big PNG with transparency and a big photo-like JPEG, made by the browser's canvas. */
async function makeImages(page: Page): Promise<{ png: Img; jpg: Img }> {
  const out = await page.evaluate(async () => {
    const make = async (w: number, h: number, type: string, alpha: boolean) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      const data = ctx.createImageData(w, h);
      let seed = 7;
      for (let i = 0; i < data.data.length; i += 4) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const x = (i / 4) % w;
        data.data[i] = (x * 255) / w;
        data.data[i + 1] = seed & 0xff;
        data.data[i + 2] = (seed >> 8) & 0xff;
        data.data[i + 3] = alpha ? (x * 255) / w : 255; // transparent on the left, opaque on the right
      }
      ctx.putImageData(data, 0, 0);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), type, 0.95));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    };
    return { png: await make(2400, 1600, 'image/png', true), jpg: await make(4000, 3000, 'image/jpeg', false) };
  });
  return { png: img('transparent.png', out.png, 2400, 1600), jpg: img('photo.jpg', out.jpg, 4000, 3000) };
}

/** Adds an image block through the `/` menu and the file picker; returns its reference. */
async function insertImage(page: Page, file: Img): Promise<string> {
  const before = await imageRefs(page);
  await addBlock(page);
  await page.keyboard.type('/image');
  const chooser = page.waitForEvent('filechooser');
  await page.keyboard.press('Enter');
  await (await chooser).setFiles(file.path);
  await expect.poll(async () => (await imageRefs(page)).length, { timeout: 30_000 }).toBe(before.length + 1);
  return (await imageRefs(page)).find((r) => !before.includes(r))!;
}

/** The image references of all image blocks, in the store. */
const imageRefs = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    Object.values((globalThis as any).__notesDev.store.getTable('blocks') as Record<string, { type: string; image: string }>)
      .filter((b) => b.type === 'image')
      .map((b) => b.image),
  );

/** SHA-256 and size of a file in the device's image storage (null when it isn't there). */
const storedFile = (page: Page, name: string) =>
  page.evaluate(async (n) => {
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const r = indexedDB.open('notit-images');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    if (!db.objectStoreNames.contains('images')) return null;
    const blob = await new Promise<Blob | undefined>((res) => {
      const r = db.transaction('images').objectStore('images').get(n);
      r.onsuccess = () => res(r.result);
      r.onerror = () => res(undefined);
    });
    db.close();
    if (!(blob instanceof Blob)) return null;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));
    return { sha: Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join(''), size: blob.size };
  }, name);

/** The shown picture of the image block with this reference: its URL and natural size once loaded. */
async function shown(page: Page, ref: string) {
  const id = await page.evaluate(
    (r) => Object.entries((globalThis as any).__notesDev.store.getTable('blocks') as Record<string, { image: string }>).find(([, b]) => b.image === r)?.[0],
    ref,
  );
  const img = page.locator(`[data-imageblock="${id}"] img`).first();
  await expect(img).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth), { timeout: 30_000 }).toBeGreaterThan(0);
  return img.evaluate((el: HTMLImageElement) => ({ src: el.src, width: el.naturalWidth, height: el.naturalHeight }));
}

async function expectOriginal(page: Page, ref: string, file: Img) {
  const name = ref.slice('img:'.length);
  expect(ref).toBe(`img:${file.sha}.${file.name.split('.').pop()}`);
  // (After a sync or an import the file may still be on its way.)
  await expect.poll(() => storedFile(page, name), { timeout: 30_000 }).toEqual({ sha: file.sha, size: file.size });
  expect(await shown(page, ref)).toMatchObject({ width: file.width, height: file.height }); // not downscaled
}

for (const [label, size] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`images keep their original bytes, show, and resize (${label})`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(size);
    await openWelcomePage(page);
    const { png, jpg } = await makeImages(page);
    expect(png.size).toBeGreaterThan(5_000_000);
    expect(jpg.size).toBeGreaterThan(5_000_000);

    const pngRef = await insertImage(page, png);
    const jpgRef = await insertImage(page, jpg);
    await expectOriginal(page, pngRef, png);
    await expectOriginal(page, jpgRef, jpg);
    // Nothing of the picture is inside the notes: the block holds only the short reference.
    const cells = await page.evaluate(() => JSON.stringify((globalThis as any).__notesDev.store.getTables()).length);
    expect(cells).toBeLessThan(200_000);

    // Resize: drag the right edge of the PNG to the left.
    const pngBlock = page.getByLabel('Image, 100% wide').first();
    await pngBlock.scrollIntoViewIfNeeded();
    const box = (await pngBlock.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.move(box.x + box.width - 3, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect
      .poll(() =>
        page.evaluate(
          (r) => (Object.values((globalThis as any).__notesDev.store.getTable('blocks')) as { image: string; imageWidth: number }[]).find((b) => b.image === r)?.imageWidth,
          pngRef,
        ),
      )
      .toBeLessThan(0.8);

    await page.getByLabel(/^Image, \d+% wide$/).first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`${label}.png`) });
  });
}

test('an image whose file is not on this device shows a calm placeholder', async ({ page }) => {
  await openWelcomePage(page);
  await page.evaluate(() => {
    const store = (globalThis as any).__notesDev.store;
    const pageId = decodeURIComponent(location.pathname.split('/').pop() ?? '');
    store.setRow('blocks', 'missing-image', {
      pageId, type: 'image', text: '', checked: false, indent: 0, childPageId: '', image: `img:${'0'.repeat(64)}.png`,
      imageWidth: 0.5, imageAspect: 2, trashedAt: 0, createdAt: 1, updatedAt: 1, order: 9e9,
    });
  });
  await expect(page.getByText('Image not on this device yet')).toBeVisible();
  await expect(page.locator('[data-imageblock="missing-image"] img')).toHaveCount(0);
  await page.getByText('Image not on this device yet').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('placeholder.png') });
});

test('a backup carries the original files; importing it on another device brings them back byte-identical', async ({ page, browser }) => {
  test.setTimeout(240_000);
  await openWelcomePage(page);
  const { png, jpg } = await makeImages(page);
  const pngRef = await insertImage(page, png);
  const jpgRef = await insertImage(page, jpg);

  await page.goto('/settings');
  const download = page.waitForEvent('download');
  await page.getByText('Export backup…', { exact: true }).click();
  const zip = await (await download).path();

  const other = await browser.newContext();
  const p2 = await other.newPage();
  await openWelcomePage(p2);
  await p2.goto('/settings');
  const chooser = p2.waitForEvent('filechooser');
  await p2.getByText('Import backup…', { exact: true }).click();
  await (await chooser).setFiles(zip);
  await p2.getByText('Merge into my notes', { exact: true }).click();
  await expect(p2.getByText(/^Merged: /)).toBeVisible({ timeout: 30_000 });

  const pageId = await page.evaluate(
    (r) => (Object.values((globalThis as any).__notesDev.store.getTable('blocks')) as { image: string; pageId: string }[]).find((b) => b.image === r)!.pageId,
    pngRef,
  );
  await p2.goto(`/page/${pageId}`);
  await expectOriginal(p2, pngRef, png);
  await expectOriginal(p2, jpgRef, jpg);
  await other.close();
});

// ---------- sync, against a real sync server (server/index.mjs) ----------

test.describe('sync', () => {
  let server: Awaited<ReturnType<typeof startSyncServer>> | undefined;

  test.beforeAll(async () => {
    server = await startSyncServer();
  });

  test.afterAll(() => server?.stop());

  /** Turns sync on (Settings → Sync account, through the development handle) and syncs the open notebook ("My notes"). */
  const connect = (page: Page, create: boolean) =>
    page.evaluate(
      async ([url, key, create]) => {
        const dev = (globalThis as any).__notesDev;
        const problem = await dev.sync.turnOnSync(url, key, create);
        if (problem) throw new Error(problem);
        if (create) return dev.sync.setNotebookSync('main', true);
        // The other device syncs its "My notes" as the first device's (its untouched welcome space makes way).
        const syncId = await new Promise<string>((done) => {
          const tick = () => dev.sync.notebooksToDownload().then((l: { id: string }[]) => (l.length ? done(l[0].id) : setTimeout(tick, 200)));
          tick();
        });
        dev.deviceStore.setPartialRow('notebooks', 'main', { sync: true, syncId, syncName: 'My notes' });
      },
      [server!.url, server!.key, create] as const,
    );

  test("two devices syncing see each other's images, byte-identical", async ({ page, browser }) => {
    test.setTimeout(240_000);
    await openWelcomePage(page);
    const { png, jpg } = await makeImages(page);
    const pngRef = await insertImage(page, png);
    await connect(page, true);

    // The other device adopts the account's notes and fetches the file.
    const other = await browser.newContext();
    const p2 = await other.newPage();
    await openWelcomePage(p2);
    await connect(p2, false);
    const pageId = await page.evaluate(
      (r) => (Object.values((globalThis as any).__notesDev.store.getTable('blocks')) as { image: string; pageId: string }[]).find((b) => b.image === r)!.pageId,
      pngRef,
    );
    await expect.poll(() => imageRefs(p2), { timeout: 30_000 }).toContain(pngRef);
    await p2.goto(`/page/${pageId}`);
    await expectOriginal(p2, pngRef, png);
    expect(server!.imageCount()).toBeGreaterThan(0); // stored on the server …
    expect(server!.storesPlain(png.sha)).toBe(false); // … encrypted, not as the original file

    // And the other way: an image added on the second device reaches the first.
    const jpgRef = await insertImage(p2, jpg);
    await page.goto(`/page/${pageId}`);
    await expect.poll(() => imageRefs(page), { timeout: 30_000 }).toContain(jpgRef);
    await expectOriginal(page, jpgRef, jpg);
    await other.close();
  });
});
