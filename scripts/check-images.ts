/**
 * Images kept in their original quality, outside the notes (src/data/imageRefs.ts):
 *  - references (`img:<sha256>.<ext>`), extensions, which images the notes refer to;
 *  - SHA-256 (Web Crypto and the pure-JS fallback) and base64;
 *  - the web/desktop image store (IndexedDB `blau-notes-images`, on a small fake) and the object URLs blocks show;
 *  - adding a picked file: the same bytes are kept, the size limit, a full disk;
 *  - backups: the files go into the backup and come back byte-identical (merge and replace); damaged ones are left
 *    out; older iOS/Android backups still import as before;
 *  - sync of the files (src/data/imageSync.ts) against a fake server: upload, download, retry later, an older
 *    server without image storage, offline, a refused key, a file too big for the server, stop.
 *
 *   npm run test:images
 */
import { createHash, randomBytes } from 'node:crypto';
import { createMergeableStore } from 'tinybase';
import { createBackup, importBackup, parseBackup } from '@/data/backup';
import * as R from '@/data/imageRefs';
import { startImageSync } from '@/data/imageSync';
import { store } from '@/data/store';
import { readBackupFile, zipBackup } from '@/lib/backupZip';
import { base64ToBytes, bytesToBase64 } from '@/lib/base64';
import type { ImageStore } from '@/lib/imageStore';
import { createImageUrls } from '@/lib/imageUrls';
import { sha256Hex, sha256HexJs } from '@/lib/sha256';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails++;
    console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`);
  } else console.log(`✓ ${name}`);
};
const g = globalThis as any;
const tick = () => new Promise((r) => setTimeout(r, 0));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const nodeSha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;
const bytesOf = async (b: Blob | null) => (b ? new Uint8Array(await b.arrayBuffer()) : null);

// ---------- references ----------

const H = 'a'.repeat(64);
eq('ref: img:<sha256>.<ext>', R.parseImageRef(`img:${H}.png`), { name: `${H}.png`, hash: H, ext: 'png' });
eq('ref: imageRef() is the inverse', R.imageRef(`${H}.png`), `img:${H}.png`);
for (const bad of [`img:${H}`, `img:${'A'.repeat(64)}.png`, `img:${H.slice(1)}.png`, `img:${H}.toolong`, `img:${H}.PNG`, `img:${H}.p/g`, `img:x${H}.png`, `img:${H}.png/x`, `data:image/png;base64,AAAA`, `doc:images/x.jpg`, `https://x/y.png`, '', 5, undefined]) {
  eq(`ref: ${JSON.stringify(bad)} is not an img: reference`, R.parseImageRef(bad), null);
}
eq('ref: isImageName', [R.isImageName(`${H}.jpg`), R.isImageName(`${H}.jpg.part`), R.isImageName(`../${H}.jpg`)], [true, false, false]);
eq(
  'ref: extension from the type, else the name, else img',
  [R.extensionFor('image/png'), R.extensionFor('IMAGE/JPEG'), R.extensionFor('image/svg+xml'), R.extensionFor('', 'Photo.JPEG'), R.extensionFor('', 'scan.TIF'), R.extensionFor('application/x-thing', 'x'), R.extensionFor('', 'a.verylongext')],
  ['png', 'jpg', 'svg', 'jpg', 'tif', 'img', 'img'],
);
eq('ref: type from the extension', [R.typeOfExtension('jpg'), R.typeOfExtension('jpeg'), R.typeOfExtension('png'), R.typeOfExtension('webp'), R.typeOfExtension('ico'), R.typeOfExtension('img')], ['image/jpeg', 'image/jpeg', 'image/png', 'image/webp', 'image/x-icon', 'application/octet-stream']);
eq(
  'ref: the images the notes refer to – trashed blocks too, each once, sorted; older kinds are not files',
  R.referencedImages({
    a: { image: `img:${'b'.repeat(64)}.jpg` },
    b: { image: `img:${H}.png`, trashedAt: 5 },
    c: { image: `img:${'b'.repeat(64)}.jpg` },
    d: { image: 'data:image/png;base64,AAAA' },
    e: { image: 'doc:images/x.jpg' },
    f: { text: 'no image' },
  }),
  [`${H}.png`, `${'b'.repeat(64)}.jpg`],
);
eq('ref: the size limit is 50 MB', [R.MAX_IMAGE_BYTES, R.MAX_IMAGE_LABEL], [50 * 1024 * 1024, '50 MB']);

// ---------- SHA-256 and base64 ----------

const enc = (s: string) => new TextEncoder().encode(s);
eq('sha256: "" (Web Crypto)', await sha256Hex(enc('')), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
eq('sha256: "abc" (pure JS)', sha256HexJs(enc('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
{
  const lengths = [0, 1, 55, 56, 57, 63, 64, 65, 119, 120, 1000, 300_001];
  const js = lengths.map((n) => {
    const b = randomBytes(n);
    return sha256HexJs(b) === nodeSha(b);
  });
  eq('sha256: pure JS matches Node at block edges and beyond', js, lengths.map(() => true));
  const b = randomBytes(70_000);
  eq('sha256: Web Crypto matches Node', await sha256Hex(b), nodeSha(b));
  const subtle = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
  eq('sha256: without Web Crypto (plain http) the pure-JS one answers', await sha256Hex(b), nodeSha(b));
  Object.defineProperty(globalThis, 'crypto', subtle!);
}
{
  const b = randomBytes(100_003);
  eq('base64: round trip of 100 kB, the same as Node’s', [same(base64ToBytes(bytesToBase64(b)), b), bytesToBase64(b) === Buffer.from(b).toString('base64')], [true, true]);
  eq('base64: empty', [bytesToBase64(new Uint8Array()), base64ToBytes('').length], ['', 0]);
  let threw = false;
  try {
    base64ToBytes('not base64!!');
  } catch {
    threw = true;
  }
  eq('base64: text that isn’t base64 throws', threw, true);
}

// ---------- a small IndexedDB (out-of-line keys, count / get / put) ----------

type Db = { version: number; stores: Map<string, Map<string, unknown>> };
const dbs = new Map<string, Db>();
let failWrites = false;
const later = (fn: () => void) => setTimeout(fn, 0);
g.indexedDB = {
  open(name: string, version: number) {
    const req: any = {};
    later(() => {
      let db = dbs.get(name);
      const upgrade = !db || db.version < version;
      if (!db) dbs.set(name, (db = { version, stores: new Map() }));
      const d = db;
      const conn = {
        createObjectStore: (s: string) => d.stores.set(s, new Map()),
        transaction(s: string, mode = 'readonly') {
          const rows = d.stores.get(s);
          if (!rows) throw new DOMException('no store', 'NotFoundError');
          const tx: any = {};
          const run = (fn: () => unknown, write = false) => {
            const r: any = {};
            later(() => {
              if (write && (mode !== 'readwrite' || failWrites)) {
                tx.error = new DOMException('Quota exceeded', 'QuotaExceededError');
                return tx.onerror?.();
              }
              r.result = fn();
              r.onsuccess?.();
              later(() => tx.oncomplete?.());
            });
            return r;
          };
          tx.objectStore = () => ({
            count: (k: string) => run(() => (rows.has(k) ? 1 : 0)),
            get: (k: string) => run(() => rows.get(k)),
            put: (v: unknown, k: string) => run(() => rows.set(k, v), true),
          });
          return tx;
        },
      };
      req.result = conn;
      if (upgrade) {
        d.version = version;
        req.onupgradeneeded?.();
      }
      req.onsuccess?.();
    });
    return req;
  },
};
const imageRows = () => dbs.get('blau-notes-images')?.stores.get('images') ?? new Map();

const { imageStore } = await import('../src/lib/imageStore.web');
{
  const bytes = randomBytes(5000);
  const name = `${nodeSha(bytes)}.png`;
  const added: string[] = [];
  const off = imageStore.onAdded((n) => added.push(n));
  eq('store: a file not there', [await imageStore.has(name), await imageStore.read(name)], [false, null]);
  await imageStore.write(name, new Blob([bytes], { type: 'image/png' }));
  const back = await imageStore.read(name);
  eq('store: kept in IndexedDB "blau-notes-images", object store "images", as a Blob under its name', [dbs.has('blau-notes-images'), imageRows().get(name) instanceof Blob], [true, true]);
  eq('store: read back byte-identical', [await imageStore.has(name), same((await bytesOf(back))!, bytes), back?.type], [true, true, 'image/png']);
  eq('store: listeners hear of added files', added, [name]);
  off();
  await imageStore.write(name, new Blob([bytes]));
  eq('store: unsubscribed listeners hear nothing', added, [name]);
  failWrites = true;
  let threw = false;
  await imageStore.write(`${H}.png`, new Blob([bytes])).catch(() => (threw = true));
  failWrites = false;
  eq('store: a failed write rejects (and adds nothing)', [threw, await imageStore.has(`${H}.png`)], [true, false]);
}

// ---------- object URLs ----------

{
  const files = new Map<string, Blob>();
  const listeners = new Set<(n: string) => void>();
  const local: ImageStore = {
    has: async (n) => files.has(n),
    read: async (n) => files.get(n) ?? null,
    write: async (n, b) => {
      files.set(n, b);
      listeners.forEach((l) => l(n));
    },
    onAdded: (l) => (listeners.add(l), () => listeners.delete(l)),
  };
  const created: string[] = [];
  const revoked: string[] = [];
  let n = 0;
  const urls = createImageUrls(local, { create: () => (created.push(`blob:${++n}`), `blob:${n}`), revoke: (u) => revoked.push(u) }, 30);
  let changes = 0;
  urls.subscribe(() => changes++);
  files.set('a.png', new Blob(['a']));
  const releaseA1 = urls.acquire('a.png');
  eq('urls: still looking at first', urls.get('a.png'), undefined);
  await tick();
  eq('urls: then an object URL (subscribers told)', [urls.get('a.png'), changes], ['blob:1', 1]);
  const releaseA2 = urls.acquire('a.png');
  await tick();
  eq('urls: a second block showing the same file shares the URL', [created, urls.alive()], [['blob:1'], 1]);
  releaseA1();
  releaseA1(); // twice changes nothing
  await sleep(50);
  eq('urls: kept while one block still shows it', revoked, []);
  releaseA2();
  const again = urls.acquire('a.png'); // re-mounted right away (moved block)
  await sleep(50);
  eq('urls: re-shown within the moment: not revoked', [revoked, urls.get('a.png')], [[], 'blob:1']);
  again();
  await sleep(50);
  eq('urls: revoked once no block shows it', [revoked, urls.alive(), urls.get('a.png')], [['blob:1'], 0, undefined]);

  const releaseB = urls.acquire('b.png');
  await tick();
  eq('urls: a file not on this device is "missing" (null)', urls.get('b.png'), null);
  await local.write('b.png', new Blob(['b']));
  await tick();
  eq('urls: once it arrives every block showing it gets a URL', urls.get('b.png'), 'blob:2');
  await local.write('c.png', new Blob(['c']));
  eq('urls: files no block shows get no URL', created, ['blob:1', 'blob:2']);
  releaseB();
  const releaseC = urls.acquire('c.png');
  releaseC();
  await tick();
  await sleep(50);
  eq('urls: let go before it was found: no URL is made', [created.length, urls.alive()], [2, 0]);
  await sleep(50);
  eq('urls: everything revoked', revoked, ['blob:1', 'blob:2']);
}

// ---------- adding a picked file ----------

const { addImageFile, pickImage } = await import('../src/lib/images.web');
{
  const png = randomBytes(300_000);
  png.set([0x89, 0x50, 0x4e, 0x47]);
  const r = await addImageFile(new Blob([png], { type: 'image/png' }), 'shot.png', 1200, 800);
  const name = `${nodeSha(png)}.png`;
  eq('add: the reference is img:<sha256 of the bytes>.png, aspect from the size', r, { src: `img:${name}`, aspect: 1.5 });
  eq('add: the original bytes are kept, unchanged', same((await bytesOf(await imageStore.read(name)))!, png), true);
  const before = imageRows().size;
  const r2 = await addImageFile(new Blob([png], { type: 'image/png' }), 'copy.png', 0, 0);
  eq('add: the same file again: same reference, stored once; unknown size → 1.5', [r2, imageRows().size], [{ src: `img:${name}`, aspect: 1.5 }, before]);
  const jpg = randomBytes(1000);
  eq('add: a type-less file gets its extension from its name', await addImageFile(new Blob([jpg]), 'IMG_1.JPEG', 3, 4), { src: `img:${nodeSha(jpg)}.jpg`, aspect: 0.75 });
  eq('add: stored with the type of its extension', (await imageStore.read(`${nodeSha(jpg)}.jpg`))?.type, 'image/jpeg');
  const big = { size: R.MAX_IMAGE_BYTES + 1, type: 'image/png', arrayBuffer: () => Promise.reject(new Error('must not be read')) } as unknown as Blob;
  eq('add: larger than 50 MB: a plain message, nothing stored', await addImageFile(big, 'huge.png'), { error: 'This image is larger than 50 MB, so it can’t be added.' });
  const exact = { size: R.MAX_IMAGE_BYTES, type: 'image/png', arrayBuffer: async () => new ArrayBuffer(8) } as unknown as Blob;
  eq('add: exactly 50 MB is fine', 'src' in (await addImageFile(exact, 'x.png')), true);
  failWrites = true;
  eq('add: storage full: a plain message', await addImageFile(new Blob([randomBytes(10)], { type: 'image/gif' })), { error: 'This image couldn’t be saved on this device. Is the disk full?' });
  failWrites = false;

  g.__imagePicker = async () => ({ canceled: true, assets: null });
  eq('pick: cancelled → null', await pickImage(), null);
  const picked = randomBytes(2000);
  const revokedUrls: string[] = [];
  const realRevoke = URL.revokeObjectURL;
  URL.revokeObjectURL = (u: string) => void revokedUrls.push(u);
  let options: any;
  g.__imagePicker = async (o: unknown) => {
    options = o;
    return { canceled: false, assets: [{ uri: 'blob:picker-1', file: new Blob([picked], { type: 'image/webp' }), fileName: 'a.webp', width: 100, height: 50 }] };
  };
  eq('pick: the picked file is kept as it is', await pickImage(), { src: `img:${nodeSha(picked)}.webp`, aspect: 2 });
  eq('pick: no quality setting (nothing is re-encoded); the picker’s URL is let go', [options, revokedUrls], [{ mediaTypes: ['images'] }, ['blob:picker-1']]);
  // A picker that gives no File object (only a URL): the bytes are fetched from it; a data: URL is not revoked.
  const viaUrl = randomBytes(700);
  const realFetch = g.fetch;
  g.fetch = async (u: string) => ({ blob: async () => (u === 'data:image/gif;base64,xyz' ? new Blob([viaUrl], { type: 'image/gif' }) : null) });
  g.__imagePicker = async () => ({ canceled: false, assets: [{ uri: 'data:image/gif;base64,xyz', width: 0, height: 0 }] });
  eq('pick: without a File the bytes come from its URL', await pickImage(), { src: `img:${nodeSha(viaUrl)}.gif`, aspect: 1.5 });
  eq('pick: a data: URL is nothing to let go', revokedUrls, ['blob:picker-1']);
  g.__imagePicker = async () => ({ canceled: false, assets: [] });
  eq('pick: no assets → null', await pickImage(), null);
  g.fetch = realFetch;
  URL.revokeObjectURL = realRevoke;
}

// ---------- backups ----------

const backupIO = await import('../src/lib/backupIO.web');
// "Replace" first saves the current notes: here into memory (the browser would download a file).
g.__backupIO = { ...backupIO, saveSafetyBackup: async () => ({ ok: true, location: 'memory' }) };
const reset = () => store.setMergeableContent(createMergeableStore().getMergeableContent());
const page = () => {
  store.setRow('spaces', 's', { rootPageId: 'p', order: 1, color: '', trashedAt: 0, createdAt: 1 });
  store.setRow('pages', 'p', { spaceId: 's', parentBlockId: '', title: 'Photos', createdAt: 1, updatedAt: 1 });
};
const block = (id: string, image: string, extra: Record<string, number> = {}) =>
  store.setRow('blocks', id, { pageId: 'p', type: 'image', text: '', image, imageWidth: 0.5, imageAspect: 1.5, indent: 0, order: 1, trashedAt: 0, createdAt: 1, updatedAt: 1, ...extra });
{
  reset();
  page();
  const photo = randomBytes(400_000);
  const pngT = randomBytes(250_000);
  const pRef = (await addImageFile(new Blob([photo], { type: 'image/jpeg' }), 'p.jpg', 4000, 3000)) as { src: string };
  const tRef = (await addImageFile(new Blob([pngT], { type: 'image/png' }), 't.png', 10, 10)) as { src: string };
  block('b1', pRef.src);
  block('b2', tRef.src, { trashedAt: 9 }); // in the Trash: still backed up (it can be restored)
  block('b3', 'data:image/png;base64,AAAA'); // an older web image: inside the notes, as before
  block('b4', `img:${'f'.repeat(64)}.png`); // not on this device (not synced here yet)
  const b = await createBackup();
  eq('backup: the files of img: images, keyed by reference; one not on the device is left out', Object.keys(b.images ?? {}).sort(), [pRef.src, tRef.src].sort());
  const text = readBackupFile(zipBackup(JSON.stringify(b)));
  const parsed = parseBackup(text);
  if (!parsed.ok) throw new Error(parsed.error);
  eq('backup: summary counts the images', parsed.summary.images, 2);

  // Restored on a device that has none of the files.
  for (const mode of ['merge', 'replace'] as const) {
    imageRows().clear();
    reset();
    await importBackup(parsed.backup, mode);
    const p = await bytesOf(await imageStore.read(R.parseImageRef(pRef.src)!.name));
    const t = await bytesOf(await imageStore.read(R.parseImageRef(tRef.src)!.name));
    eq(`import (${mode}): the files come back byte-identical`, [!!p && same(p, photo), !!t && same(t, pngT)], [true, true]);
    eq(`import (${mode}): the blocks keep their references (and the old data URL)`, ['b1', 'b2', 'b3', 'b4'].map((id) => store.getCell('blocks', id, 'image')), [pRef.src, tRef.src, 'data:image/png;base64,AAAA', `img:${'f'.repeat(64)}.png`]);
  }

  // A damaged file (bytes that don't match the name) or broken base64 is not restored; the rest is.
  imageRows().clear();
  reset();
  const tampered = structuredClone(parsed.backup);
  tampered.images![pRef.src] = bytesToBase64(randomBytes(10));
  tampered.images![tRef.src] = '!!not base64!!';
  tampered.images![`img:${'0'.repeat(64)}.png`] = bytesToBase64(new Uint8Array()); // an empty file under a wrong name
  const okBytes = randomBytes(100);
  tampered.images![`img:${nodeSha(okBytes)}.gif`] = bytesToBase64(okBytes);
  await importBackup(tampered, 'merge');
  eq('import: damaged files are left out, good ones restored', [...imageRows().keys()].sort(), [`${nodeSha(okBytes)}.gif`]);
  eq('import: the notes still import', store.getCell('blocks', 'b1', 'image'), pRef.src);

  // A file already here is kept as it is (never replaced).
  const name = R.parseImageRef(pRef.src)!.name;
  await imageStore.write(name, new Blob([photo]));
  const kept = imageRows().get(name);
  await importBackup(parsed.backup, 'merge');
  eq('import: a file already on the device is not written again', imageRows().get(name) === kept, true);

  // Older iOS/Android backups ("doc:images/…" files) still import as data URLs, as before.
  reset();
  const old = parseBackup(
    JSON.stringify({
      app: 'simple-notes', format: 1, createdAt: '2026-01-01',
      tables: {
        spaces: { s: { rootPageId: 'p', order: 1, color: '', trashedAt: 0, createdAt: 1 } },
        pages: { p: { spaceId: 's', parentBlockId: '', title: 'Phone', createdAt: 1, updatedAt: 1 } },
        blocks: {
          i1: { pageId: 'p', type: 'image', text: '', image: 'doc:images/a.png', order: 1, indent: 0, createdAt: 1, updatedAt: 1 },
          i2: { pageId: 'p', type: 'image', text: '', image: 'doc:images/b.jpg', order: 2, indent: 0, createdAt: 1, updatedAt: 1 },
          i3: { pageId: 'p', type: 'image', text: '', image: 'doc:images/gone.jpg', order: 3, indent: 0, createdAt: 1, updatedAt: 1 },
        },
      },
      images: { 'images/a.png': 'QUJD', 'images/b.jpg': 'REVG' },
    }),
  );
  if (!old.ok) throw new Error(old.error);
  await importBackup(old.backup, 'merge');
  eq('import: an older phone backup’s images become data URLs, as before', ['i1', 'i2', 'i3'].map((id) => store.getCell('blocks', id, 'image')), ['data:image/png;base64,QUJD', 'data:image/jpeg;base64,REVG', 'doc:images/gone.jpg']);
  g.__backupIO = undefined;
}

// ---------- sync of the files ----------

type Req = [string, string];
function fakeServer() {
  const files = new Map<string, Uint8Array>();
  const log: Req[] = [];
  const s = {
    files,
    log,
    mode: 'ok' as 'ok' | 'old' | 'offline' | 'refused' | 'corrupt',
    maxBytes: Infinity,
    /** An answer of its own for a request (a proxy's error page, a server error); undefined: the normal one. */
    answer: undefined as undefined | ((method: string, name: string) => Response | undefined),
    /** Waits before answering (to act while a round is under way). */
    hold: undefined as undefined | Promise<void>,
    fetch: async (url: string, init: RequestInit = {}) => {
      const method = String(init.method ?? 'GET');
      log.push([method, url]);
      await s.hold;
      if (s.mode === 'offline') throw new TypeError('Failed to fetch');
      const own = s.answer?.(method, url.split('/').pop()!);
      if (own) return own;
      // An older server: its web app answers every GET/HEAD; PUT is not allowed.
      if (s.mode === 'old') return new Response(method === 'HEAD' ? null : '<!doctype html>', { status: method === 'PUT' ? 405 : 200 });
      const h = { 'X-Blau-Images': '1' };
      const m = /^https:\/\/notes\.test\/images\/max\/([^/]+)$/.exec(url);
      if (!m) return new Response('not found', { status: 404, headers: h });
      if (s.mode === 'refused' || (init.headers as Record<string, string>)?.Authorization !== 'Bearer k&1') return new Response('no', { status: 401, headers: h });
      const name = m[1];
      if (method === 'HEAD') return new Response(null, { status: files.has(name) ? 200 : 404, headers: h });
      if (method === 'GET') {
        const f = files.get(name);
        if (!f) return new Response('not found', { status: 404, headers: h });
        return new Response((s.mode === 'corrupt' ? randomBytes(f.length) : f) as Uint8Array<ArrayBuffer>, { status: 200, headers: h });
      }
      const body = init.body ? new Uint8Array(await (init.body as Blob).arrayBuffer()) : new Uint8Array();
      if (body.length > s.maxBytes) return new Response('too big', { status: 413, headers: h });
      if (nodeSha(body) !== name.split('.')[0]) return new Response('mismatch', { status: 400, headers: h });
      if (files.has(name)) return new Response('already stored', { status: 200, headers: h });
      files.set(name, body);
      return new Response('stored', { status: 201, headers: h });
    },
  };
  return s;
}
function memoryStore() {
  const files = new Map<string, Blob>();
  const added: string[] = [];
  const local: ImageStore = {
    has: async (n) => files.has(n),
    read: async (n) => files.get(n) ?? null,
    write: async (n, b) => {
      files.set(n, b);
      added.push(n);
    },
    onAdded: () => () => {},
  };
  return { files, added, local };
}
const target = { server: 'https://notes.test', user: 'max', key: 'k&1' };
const file = (n: number) => {
  const b = randomBytes(n);
  return { bytes: b, name: `${nodeSha(b)}.png` };
};
const settle = async (ms = 0) => {
  for (let i = 0; i < 20; i++) await tick();
  if (ms) await sleep(ms);
  for (let i = 0; i < 20; i++) await tick();
};
{
  reset();
  page();
  const server = fakeServer();
  const ours = file(3000);
  const theirs = file(4000);
  const dev = memoryStore();
  dev.files.set(ours.name, new Blob([ours.bytes]));
  server.files.set(theirs.name, theirs.bytes);
  block('mine', R.imageRef(ours.name));
  block('other', R.imageRef(theirs.name));
  block('legacy', 'data:image/png;base64,AAAA');
  const sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 40, maxRetryMs: 100, debounceMs: 20 });
  await sync.kick();
  eq('sync: our file is uploaded (HEAD 404, then PUT), byte-identical', [server.log.filter(([m]) => m !== 'GET').map(([m]) => m), same(server.files.get(ours.name)!, ours.bytes)], [['HEAD', 'PUT'], true]);
  eq('sync: their file is downloaded and kept byte-identical', [dev.added, same((await bytesOf(dev.files.get(theirs.name)!))!, theirs.bytes)], [[theirs.name], true]);
  eq('sync: the downloaded file has its image type', dev.files.get(theirs.name)?.type, 'image/png');
  eq('sync: the URL is <server>/images/<user>/<name>', server.log.find(([m]) => m === 'GET')?.[1], `https://notes.test/images/max/${theirs.name}`);
  eq('sync: older images (data URLs) are not files: no requests for them', server.log.length, 3);
  const n = server.log.length;
  await sync.kick();
  eq('sync: a second exchange asks nothing again (both are in place)', server.log.length, n);

  // A new image block (here or from another device) is checked shortly after, without an exchange.
  const later = file(500);
  dev.files.set(later.name, new Blob([later.bytes]));
  block('new', R.imageRef(later.name));
  await settle(60);
  eq('sync: a new image reference is uploaded shortly after', server.files.has(later.name), true);

  // Not uploaded by the other device yet: tried again later until it is there.
  const pending = file(600);
  block('pending', R.imageRef(pending.name));
  await settle(40);
  const asked = server.log.filter(([, u]) => u.endsWith(pending.name)).length;
  eq('sync: a file nobody uploaded yet is asked for (404)…', asked >= 1, true);
  eq('sync: … and shows as not here meanwhile', dev.files.has(pending.name), false);
  server.files.set(pending.name, pending.bytes);
  await settle(250);
  eq('sync: … and fetched once the other device uploaded it', dev.files.has(pending.name), true);
  sync.stop();
}
{
  // Damaged on the way: not kept; fetched again later.
  reset();
  page();
  const server = fakeServer();
  const theirs = file(2000);
  server.files.set(theirs.name, theirs.bytes);
  server.mode = 'corrupt';
  const dev = memoryStore();
  block('b', R.imageRef(theirs.name));
  const sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 30, maxRetryMs: 60 });
  await sync.kick();
  eq('sync: bytes that don’t match the name are not kept', dev.files.size, 0);
  server.mode = 'ok';
  await settle(120);
  eq('sync: … and the file is fetched again later', dev.files.has(theirs.name) && same((await bytesOf(dev.files.get(theirs.name)!))!, theirs.bytes), true);
  sync.stop();
}
{
  // An older server without image storage, offline, a refused key: nothing is uploaded or believed; quiet retries
  // that wait longer each time; it all works once the server can.
  for (const mode of ['old', 'offline', 'refused'] as const) {
    reset();
    page();
    const server = fakeServer();
    server.mode = mode;
    const ours = file(1000);
    const dev = memoryStore();
    dev.files.set(ours.name, new Blob([ours.bytes]));
    block('b', R.imageRef(ours.name));
    block('c', R.imageRef(file(10).name)); // not checked: the round stops at the first answer the server can't give
    const warn = console.warn;
    const error = console.error;
    let noise = 0;
    console.warn = console.error = () => noise++;
    const sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 10, maxRetryMs: 1000 });
    await sync.kick();
    eq(`${mode}: one request (the round stops there), nothing uploaded`, [server.log.length, server.files.size], [1, 0]);
    await settle(160);
    const tries = server.log.length;
    // At 0, 10, 30, 70, 150 ms (then 310): waiting twice as long each time – not every 10 ms, not 1 s at once.
    eq(`${mode}: tried again later, waiting longer each time`, [tries >= 3, tries <= 6], [true, true]);
    eq(`${mode}: no messages`, noise, 0);
    console.warn = warn;
    console.error = error;
    server.mode = 'ok';
    await sync.kick(); // the next exchange of notes
    eq(`${mode}: uploaded once the server can`, same(server.files.get(ours.name) ?? new Uint8Array(), ours.bytes), true);
    sync.stop();
    const after = server.log.length;
    await settle(150);
    eq(`${mode}: nothing after stop`, server.log.length, after);
  }
}
{
  // Too big for the server (or a file that doesn't match its name): not sent again in this session.
  reset();
  page();
  const server = fakeServer();
  server.maxBytes = 100;
  const big = file(1000);
  const dev = memoryStore();
  dev.files.set(big.name, new Blob([big.bytes]));
  block('b', R.imageRef(big.name));
  const sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 20, maxRetryMs: 40 });
  await sync.kick();
  await settle(100);
  eq('413: tried once, not again', server.log.map(([m]) => m), ['HEAD', 'PUT']);
  sync.stop();

  // A local file that vanished between "has" and "read", or a store that fails: tried later, nothing breaks.
  reset();
  page();
  const s2 = fakeServer();
  const f = file(100);
  let reads = 0;
  const flaky: ImageStore = {
    has: async () => true,
    read: async () => (++reads === 1 ? null : new Blob([f.bytes])),
    write: async () => {},
    onAdded: () => () => {},
  };
  block('b', R.imageRef(f.name));
  const sync2 = startImageSync(target, { local: flaky, fetch: s2.fetch as typeof fetch, minRetryMs: 20, maxRetryMs: 40 });
  await sync2.kick();
  eq('vanished file: nothing sent yet', s2.files.size, 0);
  await settle(80);
  eq('vanished file: sent on the next try', s2.files.has(f.name), true);
  sync2.stop();

  reset();
  page();
  const s3 = fakeServer();
  const broken: ImageStore = {
    has: async () => Promise.reject(new Error('storage gone')),
    read: async () => null,
    write: async () => {},
    onAdded: () => () => {},
  };
  block('b', R.imageRef(f.name));
  const sync3 = startImageSync(target, { local: broken, fetch: s3.fetch as typeof fetch, minRetryMs: 20, maxRetryMs: 40 });
  let threw = false;
  await sync3.kick().catch(() => (threw = true));
  eq('a failing image store doesn’t throw', threw, false);
  broken.has = async () => true;
  broken.read = async () => new Blob([f.bytes]);
  await settle(60);
  eq('… and once it works again the file is sent', s3.files.has(f.name), true);
  sync3.stop();
}
{
  // Answers other than the usual ones.
  const setup = (...names: string[]) => {
    reset();
    page();
    const server = fakeServer();
    const dev = memoryStore();
    names.forEach((n, i) => block(`b${i}`, R.imageRef(n)));
    return { server, dev };
  };
  const methods = (server: ReturnType<typeof fakeServer>) => server.log.map(([m]) => m);

  // The server has it already: nothing is sent, and it isn't asked again.
  const a = file(300);
  let { server, dev } = setup(a.name);
  dev.files.set(a.name, new Blob([a.bytes]));
  server.files.set(a.name, a.bytes);
  let sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 10, maxRetryMs: 20 });
  await sync.kick();
  await settle(40);
  eq('on the server already: HEAD only, once', methods(server), ['HEAD']);
  sync.stop();

  // A server error on HEAD: nothing is sent blindly; asked again later.
  ({ server, dev } = setup(a.name));
  dev.files.set(a.name, new Blob([a.bytes]));
  server.answer = (m) => (m === 'HEAD' ? new Response(null, { status: 500, headers: { 'X-Blau-Images': '1' } }) : undefined);
  sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 10, maxRetryMs: 20 });
  await sync.kick();
  eq('HEAD 500: no PUT', methods(server), ['HEAD']);
  server.answer = undefined;
  await settle(40);
  eq('HEAD 500: asked again later, then sent', [methods(server).slice(0, 3), server.files.has(a.name)], [['HEAD', 'HEAD', 'PUT'], true]);
  sync.stop();

  // A server error on PUT: sent again later. "Already stored" (200) counts as done.
  ({ server, dev } = setup(a.name));
  dev.files.set(a.name, new Blob([a.bytes]));
  let puts = 0;
  server.answer = (m) => (m === 'PUT' && ++puts === 1 ? new Response('oops', { status: 500, headers: { 'X-Blau-Images': '1' } }) : undefined);
  sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 10, maxRetryMs: 20 });
  await sync.kick();
  eq('PUT 500: not stored yet', server.files.has(a.name), false);
  await settle(40);
  eq('PUT 500: sent again later', server.files.has(a.name), true);
  const done = server.log.length;
  await settle(40);
  eq('PUT 500: then left alone', server.log.length, done);
  sync.stop();

  ({ server, dev } = setup(a.name));
  dev.files.set(a.name, new Blob([a.bytes]));
  server.answer = (m) => (m === 'HEAD' ? new Response(null, { status: 404, headers: { 'X-Blau-Images': '1' } }) : undefined);
  server.files.set(a.name, a.bytes); // HEAD says missing, PUT finds it there (another device was faster)
  sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 10, maxRetryMs: 20 });
  await sync.kick();
  await settle(40);
  eq('PUT 200 (already stored): done, not sent again', methods(server), ['HEAD', 'PUT']);
  sync.stop();

  // A proxy in front of the server refuses the upload with its own page (no X-Blau-Images): the round stops there.
  const b = file(400);
  ({ server, dev } = setup(a.name, b.name));
  dev.files.set(a.name, new Blob([a.bytes]));
  dev.files.set(b.name, new Blob([b.bytes]));
  server.answer = (m) => (m === 'PUT' ? new Response('Request Entity Too Large', { status: 413 }) : undefined);
  sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 1000, maxRetryMs: 1000 });
  await sync.kick();
  eq('a proxy’s answer to PUT: the round stops (the other file isn’t tried)', methods(server), ['HEAD', 'PUT']);
  server.answer = undefined;
  await sync.kick();
  eq('… and both go once the server answers itself', [server.files.has(a.name), server.files.has(b.name)], [true, true]);
  sync.stop();

  // Two checks at once (an exchange and a new image): one round, each file asked for once; what changed during
  // the round is checked right after it, without waiting for a retry.
  ({ server, dev } = setup(a.name));
  dev.files.set(a.name, new Blob([a.bytes]));
  let release!: () => void;
  server.hold = new Promise<void>((r) => (release = r));
  sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 1000, maxRetryMs: 1000, debounceMs: 1000 });
  const first = sync.kick();
  const second = sync.kick();
  dev.files.set(b.name, new Blob([b.bytes]));
  block('late', R.imageRef(b.name));
  const third = sync.kick();
  release();
  server.hold = undefined;
  await Promise.all([first, second, third]);
  eq('two checks at once: one round, then the change', [methods(server), server.files.has(a.name), server.files.has(b.name)], [['HEAD', 'PUT', 'HEAD', 'PUT'], true, true]);
  sync.stop();

  // Stopped during a round: nothing more is asked.
  const c = file(500);
  ({ server, dev } = setup(a.name, c.name));
  server.hold = new Promise<void>((r) => (release = r));
  sync = startImageSync(target, { local: dev.local, fetch: server.fetch as typeof fetch, minRetryMs: 10, maxRetryMs: 10 });
  const round = sync.kick();
  sync.stop();
  release();
  await round;
  await settle(40);
  eq('stopped during a round: only the request already on its way', server.log.length, 1);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
