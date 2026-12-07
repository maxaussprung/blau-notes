/**
 * Phone file handling, on an in-memory expo-file-system (scripts/model-test/hooks.mjs routes it to globalThis):
 * - src/lib/images.ts: a picked image is copied into Documents/images and referenced as "doc:images/…", so it
 *   survives app updates (iOS moves the app's folder).
 * - src/lib/backupIO.ts: backups embed those images and restore them – never writing outside the images folder,
 *   whatever a backup file says – and exports, safety backups and picked files go where they should.
 *
 *   npm run test:nativefiles
 */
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
  create() { files.set(this.uri, ''); }
  delete() { files.delete(this.uri); }
  writeSync(d: Uint8Array) { files.set(this.uri, new TextDecoder().decode(d)); }
  async write(data: string, o: { encoding: string }) { files.set(this.uri, o.encoding === 'base64' ? Buffer.from(data, 'base64').toString() : data); }
  async base64() { return b64(files.get(this.uri) ?? ''); }
  async bytes() { return new TextEncoder().encode(files.get(this.uri) ?? ''); }
  async copy(to: File) {
    if (!files.has(this.uri)) throw new Error('missing');
    files.set(to.uri, files.get(this.uri)!);
  }
}
g.__expoFileSystem = { Directory, File, Paths: { document: DOC } };

const images = await import('../src/lib/images.ts');
const io = await import('../src/lib/backupIO.ts');

// ---------- picking an image ----------

files.set('/tmp/picker/IMG_0001.HEIC', 'photo bytes');
let pick: unknown = { canceled: true, assets: null };
g.__imagePicker = async () => pick;
eq('image: cancelled → nothing, nothing copied', [await images.pickImage(), files.size], [null, 1]);
pick = { canceled: false, assets: [{ uri: '/tmp/picker/IMG_0001.HEIC', fileName: 'IMG_0001.HEIC', width: 3000, height: 4000 }] };
const picked = (await images.pickImage())!;
const rel = picked.src.slice('doc:'.length);
eq('image: referenced as doc:images/<id>.<ext, lower case>', /^doc:images\/\w+\.heic$/.test(picked.src), true);
eq('image: copied into Documents/images, aspect kept', [files.get(`${DOC}/${rel}`), picked.aspect], ['photo bytes', 0.75]);
eq('image: resolves to the current Documents folder', images.resolveImage(picked.src), `${DOC}/${rel}`);
eq('image: other sources resolve to themselves', images.resolveImage('https://x/y.png'), 'https://x/y.png');
eq(
  'image: shown from its file; web/desktop img: files (no store on the phone yet) show the placeholder',
  [images.useImageSource(picked.src), images.useImageSource(`img:${'a'.repeat(64)}.png`)],
  [{ uri: `${DOC}/${rel}` }, { missing: true }],
);
pick = { canceled: false, assets: [{ uri: '/tmp/picker/IMG_0001.HEIC' }] };
{
  const p = (await images.pickImage())!;
  eq('image: no name or size → .jpg and a default shape', [/\.jpg$/.test(p.src), p.aspect], [true, 1.5]);
}

// ---------- backups embed and restore images ----------

const blocks = {
  a: { type: 'image', image: picked.src },
  b: { type: 'image', image: 'doc:images/missing.png' },
  c: { type: 'image', image: 'data:image/png;base64,AAAA' },
  d: { type: 'text', text: 'no image' },
};
eq('backup: embeds the images that exist, by path', await io.collectImages(blocks), { [rel]: b64('photo bytes') });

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
eq('export without a share sheet: saved in Backups', await io.exportFile(data, 'b1.zip'), { ok: true, location: 'Files app → Blau Notes → Backups/b1.zip' });
eq('export: the file is there', files.get(`${DOC}/Backups/b1.zip`), 'zip bytes');
g.__share = (...a: unknown[]) => void shared.push(a);
await io.exportFile(new TextEncoder().encode('newer'), 'b1.zip');
eq('export again with the same name: replaced, then offered in the share sheet', [files.get(`${DOC}/Backups/b1.zip`), (shared[0] as any[])[0], (shared[0] as any[])[1].mimeType], ['newer', `${DOC}/Backups/b1.zip`, 'application/zip']);
eq('safety backup: into Backups', [await io.saveSafetyBackup(data, 'safe.zip'), files.get(`${DOC}/Backups/safe.zip`)], [{ ok: true, location: 'Files app → Blau Notes → Backups/safe.zip' }, 'zip bytes']);
eq('the folder is fixed and always ready', [io.folderKind, await io.backupFolderReady(), await io.requestFolderPermission(), await io.chooseFolder(), io.currentFolderLabel()],
  ['fixed', true, true, 'Files app → Blau Notes → Backups', 'Files app → Blau Notes → Backups']);
eq('no separate pre-update copy (Backups is always there)', [(await io.keepPreUpdateCopy(data)).ok, await io.readPreUpdateCopy()], [false, null]);

eq('pick a backup: cancelled', await io.pickFile(), null);
files.set('/cache/picked.zip', 'picked zip');
let pickerOptions: any;
g.__documentPicker = (o: unknown) => ((pickerOptions = o), { canceled: false, assets: [{ uri: '/cache/picked.zip' }] });
eq('pick a backup: its bytes', new TextDecoder().decode((await io.pickFile())!), 'picked zip');
eq('pick a backup: zip and older json files are offered', ['application/zip', 'application/json'].every((t) => pickerOptions.type.includes(t)), true);
g.__documentPicker = () => ({ canceled: false, assets: [] });
eq('pick a backup: no file', await io.pickFile(), null);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
