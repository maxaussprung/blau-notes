/**
 * Phone file handling, on an in-memory expo-file-system (scripts/model-test/hooks.mjs routes it to globalThis):
 * - src/lib/imageStore.ts: `img:` files in Documents/notit-images – added, never replaced, never half-written.
 * - src/lib/images.ts: a picked image is kept unchanged as an `img:<sha256>.<ext>` file; older "doc:images/…"
 *   files still show; a block waiting for a file shows it once it arrives.
 * - src/lib/backupIO.ts: backups embed both kinds of images and restore them – `img:` files only when their bytes
 *   match their name, older ones never outside the images folder, whatever a backup file says – and exports,
 *   safety backups and picked files go where they should.
 *
 *   npm run test:nativefiles
 */
import { createHash } from 'node:crypto';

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

// path → content ('' for an empty file); directories are implied by paths, plus the ones created.
const files = new Map<string, string>();
const dirs = new Set<string>(['/Documents']);
const DOC = '/Documents';
const join = (...parts: unknown[]) =>
  parts.map((p) => (p instanceof Directory || p instanceof File ? p.uri : String(p))).join('/').replace(/\/+/g, '/');
const b64 = (s: string) => Buffer.from(s).toString('base64');
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const text = (d: string | Uint8Array) => (typeof d === 'string' ? d : new TextDecoder().decode(d));
/** Set to make the next writes and copies fail (a full disk). */
let diskFull = false;
class Directory {
  uri: string;
  constructor(...parts: unknown[]) { this.uri = join(...parts); }
  get exists() { return dirs.has(this.uri); }
  create() { dirs.add(this.uri); }
}
class File {
  uri: string;
  constructor(...parts: unknown[]) { this.uri = join(...parts); }
  get exists() { return files.has(this.uri); }
  get size() { return files.has(this.uri) ? Buffer.byteLength(files.get(this.uri)!) : null; }
  create() { files.set(this.uri, ''); }
  delete() { files.delete(this.uri); }
  writeSync(d: Uint8Array) { files.set(this.uri, new TextDecoder().decode(d)); }
  async write(data: string | Uint8Array, o?: { encoding: string }) {
    if (diskFull) throw new Error('disk full');
    files.set(this.uri, o?.encoding === 'base64' ? Buffer.from(data as string, 'base64').toString() : text(data));
  }
  async base64() { return b64(files.get(this.uri) ?? ''); }
  async bytes() { return new TextEncoder().encode(files.get(this.uri) ?? ''); }
  async digest(alg: string) {
    if (alg !== 'SHA-256') throw new Error(alg);
    return sha(files.get(this.uri)!);
  }
  async copy(to: File) {
    if (!files.has(this.uri)) throw new Error('missing');
    if (diskFull) {
      files.set(to.uri, 'half'); // a copy cut short
      throw new Error('disk full');
    }
    files.set(to.uri, files.get(this.uri)!);
  }
  async move(to: File) {
    files.set(to.uri, files.get(this.uri)!);
    files.delete(this.uri);
    this.uri = to.uri;
  }
}
g.__expoFileSystem = { Directory, File, Paths: { document: DOC } };

const { imageStore, imageFile } = await import('../src/lib/imageStore.ts');
const images = await import('../src/lib/images.ts');
const io = await import('../src/lib/backupIO.ts');
const IMG = `${DOC}/notit-images`;
const enc = (s: string) => new TextEncoder().encode(s);

// ---------- the image store ----------

{
  const name = `${sha('stored')}.png`;
  const added: string[] = [];
  const off = imageStore.onAdded((n) => added.push(n));
  eq('store: a file not there', [await imageStore.has(name), await imageStore.read(name)], [false, null]);
  await imageStore.write(name, enc('stored'));
  eq('store: kept as Documents/notit-images/<name>, folder created', [dirs.has(IMG), files.get(`${IMG}/${name}`), await imageStore.has(name)], [true, 'stored', true]);
  eq('store: read gives the file', ((await imageStore.read(name)) as unknown as File | null)?.uri, `${IMG}/${name}`);
  eq('store: listeners hear of added files', added, [name]);
  await imageStore.write(name, enc('other bytes'));
  eq('store: an existing file is never replaced (and nobody is told again)', [files.get(`${IMG}/${name}`), added], ['stored', [name]]);
  off();
  const full = `${sha('full')}.png`;
  diskFull = true;
  let threw = false;
  await imageStore.write(full, enc('full')).catch(() => (threw = true));
  diskFull = false;
  eq('store: a failed write rejects and leaves no file, not even a part', [threw, [...files.keys()].filter((k) => k.includes(full))], [true, []]);
  files.set(`${IMG}/${full}.part`, 'left from a crash');
  await imageStore.write(full, enc('full'));
  eq('store: a part left from before is replaced', [files.get(`${IMG}/${full}`), files.has(`${IMG}/${full}.part`)], ['full', false]);
  let refused = 0;
  for (const n of ['../escape.png', 'a/b.png', '', 'x']) await imageStore.has(n).catch(() => refused++);
  eq('store: names that could leave the folder are refused', refused, 4);
}

// ---------- picking an image ----------

files.set('/tmp/picker/IMG_0001.JPG', 'photo bytes');
let pick: unknown = { canceled: true, assets: null };
let pickOptions: any;
g.__imagePicker = async (o: unknown) => ((pickOptions = o), pick);
const count = files.size;
eq('image: cancelled → nothing, nothing copied', [await images.pickImage(), files.size], [null, count]);
eq('image: the original is asked for, not a smaller copy', [pickOptions.quality, pickOptions.allowsEditing, pickOptions.preferredAssetRepresentationMode], [undefined, undefined, 'current']);
pick = { canceled: false, assets: [{ uri: '/tmp/picker/IMG_0001.JPG', fileName: 'IMG_0001.JPG', mimeType: 'image/jpeg', width: 3000, height: 4000 }] };
const picked = (await images.pickImage()) as { src: string; aspect: number };
const pickedName = `${sha('photo bytes')}.jpg`;
eq('image: referenced as img:<sha256>.<ext>, aspect kept', picked, { src: `img:${pickedName}`, aspect: 0.75 });
eq('image: the same bytes in the image store; the picked file is left alone', [files.get(`${IMG}/${pickedName}`), files.get('/tmp/picker/IMG_0001.JPG')], ['photo bytes', 'photo bytes']);
eq('image: shown from its file', images.imageSource(picked.src), { uri: `${IMG}/${pickedName}` });
pick = { canceled: false, assets: [{ uri: '/tmp/picker/IMG_0001.JPG' }] };
eq('image: picked again → the same file; no name, type or size → from the path, a default shape', await images.pickImage(), { src: `img:${pickedName}`, aspect: 1.5 });
files.set('/tmp/picker/scan', 'scan');
pick = { canceled: false, assets: [{ uri: '/tmp/picker/scan', mimeType: 'image/png', width: 2, height: 1 }] };
eq('image: the extension from the type', await images.pickImage(), { src: `img:${sha('scan')}.png`, aspect: 2 });
pick = { canceled: false, assets: [{ uri: '/tmp/picker/scan', fileSize: 50 * 1024 * 1024 + 1 }] };
eq('image: too big → a plain message', await images.pickImage(), { error: 'This image is larger than 50 MB, so it can’t be added.' });
files.set('/tmp/picker/new.gif', 'new gif');
pick = { canceled: false, assets: [{ uri: '/tmp/picker/new.gif', mimeType: 'image/gif' }] };
diskFull = true;
eq('image: storage full → a plain message', await images.pickImage(), { error: 'This image couldn’t be saved on this device. Is the storage full?' });
diskFull = false;
eq('image: … and no half file under its name', [...files.keys()].filter((k) => k.includes(sha('new gif'))), []);

// Older phone images and other sources.
files.set(`${DOC}/images/old.jpg`, 'old photo');
eq('image: older doc:images/… files still show from the current Documents folder', images.imageSource('doc:images/old.jpg'), { uri: `${DOC}/images/old.jpg` });
eq('image: web links and data URLs as they are', [images.imageSource('https://x/y.png'), images.resolveImage('data:image/png;base64,AAAA')], [{ uri: 'https://x/y.png' }, 'data:image/png;base64,AAAA']);
const waiting = `${sha('later')}.png`;
eq('image: an img: file not here yet shows the placeholder', images.imageSource(`img:${waiting}`), { missing: true });
await imageStore.write(waiting, enc('later'));
eq('image: … and itself once it arrives', images.imageSource(`img:${waiting}`), { uri: imageFile(waiting).uri });
const rel = 'images/old.jpg';

// ---------- backups embed and restore images ----------

const blocks = {
  a: { type: 'image', image: 'doc:images/old.jpg' },
  b: { type: 'image', image: 'doc:images/missing.png' },
  c: { type: 'image', image: 'data:image/png;base64,AAAA' },
  d: { type: 'text', text: 'no image' },
  e: { type: 'image', image: picked.src },
  f: { type: 'image', image: `img:${sha('not here')}.png` },
};
eq('backup: embeds the images that exist – img: files by reference, older ones by path', await io.collectImages(blocks), {
  [picked.src]: b64('photo bytes'),
  [rel]: b64('old photo'),
});
{
  const inStore = () => [...files.keys()].filter((k) => k.startsWith(`${IMG}/`)).length;
  const was = inStore();
  const good = `${sha('from the web')}.webp`;
  const wrong = `${sha('expected')}.png`;
  const kept = `${sha('stored')}.png`;
  await io.prepareImport({
    tables: {},
    images: { [`img:${good}`]: b64('from the web'), [`img:${wrong}`]: b64('something else'), [`img:${kept}`]: b64('replaced?'), 'img:not-a-name.png': b64('x'), [`img:${sha('bad')}.png`]: '%%%' },
  } as any);
  eq('restore: img: files go into the image store when their bytes match their name; files here are kept', [files.get(`${IMG}/${good}`), files.has(`${IMG}/${wrong}`), files.get(`${IMG}/${kept}`)], ['from the web', false, 'stored']);
  eq('restore: nothing else lands in the image store', inStore(), was + 1);
}

const before = new Map(files);
const tables = { blocks: { x: { type: 'text' } } } as any;
const restored = await io.prepareImport({
  tables,
  images: {
    'images/new.png': b64('new image'),
    [rel]: b64('restored over'),
    '../Backups/evil.zip': b64('x'),
    'images/../../escape.png': b64('x'),
    'images/sub/deep.png': b64('x'),
    '/etc/passwd': b64('x'),
  },
} as any);
eq('restore: the tables pass through', restored, tables);
eq('restore: images are written into Documents/images', [files.get(`${DOC}/images/new.png`), files.get(`${DOC}/${rel}`)], ['new image', 'restored over']);
eq('restore: nothing is written outside the images folder',
  [...files.keys()].filter((k) => !before.has(k) && !k.startsWith(`${DOC}/images/`)), []);
eq('restore: nor into sub-folders of it', files.has(`${DOC}/images/sub/deep.png`), false);
files.delete(`${DOC}/images/new.png`);
dirs.delete(`${DOC}/images`);
await io.prepareImport({ tables, images: { 'images/again.png': b64('again') } } as any);
eq('restore: creates the images folder when it is missing', [dirs.has(`${DOC}/images`), files.get(`${DOC}/images/again.png`)], [true, 'again']);
eq('restore: a backup without images', await io.prepareImport({ tables } as any), tables);

// ---------- backup files ----------

const shared: unknown[] = [];
const data = new TextEncoder().encode('zip bytes');
eq('export without a share sheet: saved in Backups', await io.exportFile(data, 'b1.zip'), { ok: true, location: 'Files app → Notit → Backups/b1.zip' });
eq('export: the file is there', files.get(`${DOC}/Backups/b1.zip`), 'zip bytes');
g.__share = (...a: unknown[]) => void shared.push(a);
await io.exportFile(new TextEncoder().encode('newer'), 'b1.zip');
eq('export again with the same name: replaced, then offered in the share sheet', [files.get(`${DOC}/Backups/b1.zip`), (shared[0] as any[])[0], (shared[0] as any[])[1].mimeType], ['newer', `${DOC}/Backups/b1.zip`, 'application/zip']);
eq('safety backup: into Backups', [await io.saveSafetyBackup(data, 'safe.zip'), files.get(`${DOC}/Backups/safe.zip`)], [{ ok: true, location: 'Files app → Notit → Backups/safe.zip' }, 'zip bytes']);
eq('the folder is fixed and always ready', [io.folderKind, await io.backupFolderReady(), await io.requestFolderPermission(), await io.chooseFolder(), io.currentFolderLabel()],
  ['fixed', true, true, 'Files app → Notit → Backups', 'Files app → Notit → Backups']);
eq('no separate pre-update copy (Backups is always there)', [(await io.keepPreUpdateCopy(data)).ok, await io.readPreUpdateCopy()], [false, null]);

eq('pick a backup: cancelled', await io.pickFile(), null);
files.set('/cache/picked.zip', 'picked zip');
let pickerOptions: any;
g.__documentPicker = (o: unknown) => ((pickerOptions = o), { canceled: false, assets: [{ uri: '/cache/picked.zip' }] });
eq('pick a backup: its bytes', new TextDecoder().decode((await io.pickFile())!), 'picked zip');
eq('pick a backup: zip and older json files are offered', ['application/zip', 'application/json'].every((t) => pickerOptions.type.includes(t)), true);
g.__documentPicker = () => ({ canceled: false, assets: [] });
eq('pick a backup: no file', await io.pickFile(), null);

// Hermes has no Web Crypto: without the polyfill "Create sync key" threw "crypto.getRandomValues must be defined".
{
  const webCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
  g.__expoGetRandomValues = (a: Uint8Array) => a.fill(7);
  await import('../src/lib/cryptoPolyfill.ts');
  eq('crypto: random numbers come from expo-crypto where there are none', Array.from(g.crypto.getRandomValues(new Uint8Array(3))), [7, 7, 7]);
  const { createSyncKey } = await import('../src/lib/syncKey.ts');
  eq('crypto: "Create sync key" works with them', createSyncKey().split(' ').length, 24);
  Object.defineProperty(globalThis, 'crypto', webCrypto);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
