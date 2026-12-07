// Automatic backups are all kept: writing a new one into a backup folder that already holds more than 30 older
// ones (and other files) deletes and changes none of them – for each platform's real backupIO code, run against an
// in-memory folder. `node --import ./scripts/model-test/register.mjs scripts/check-backup-folder.ts <platform>`
// with platform browser (Chromium folder), desktop (Tauri) or native (iOS Documents/Backups).
let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g !== w) { fails++; console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`); } else console.log(`✓ ${name}`);
};

const platform = process.argv[2];
if (!['browser', 'desktop', 'native'].includes(platform)) {
  console.log('usage: check-backup-folder.ts browser|desktop|native');
  process.exit(2);
}

// The folder: file name → content. Everything that deletes is counted.
const folder = new Map<string, string>();
const deleted: string[] = [];
const text = (d: Uint8Array) => new TextDecoder().decode(d);
const bytes = (s: string) => new TextEncoder().encode(s);

// 33 automatic backups of the current name, older .json ones and ones from when the app was Simple Notes – 40 in
// all – plus a manual export, a safety backup and an unrelated file.
const before: [string, string][] = [];
const pad = (n: number) => String(n).padStart(2, '0');
for (let i = 0; i < 33; i++) {
  const d = new Date(2026, 9, 1 + i); // 1 October – 2 November
  before.push([`blau-notes-auto-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-080000.zip`, `auto ${i}`]);
}
for (let day = 1; day <= 4; day++) before.push([`blau-notes-auto-2026-09-0${day}-080000.json`, `old json ${day}`]);
for (let day = 1; day <= 3; day++) before.push([`simple-notes-auto-2025-06-0${day}-080000.json`, `simple ${day}`]);
before.push(['blau-notes-manual-2026-12-01-120000.zip', 'manual'], ['blau-notes-before-import-2026-12-02-120000.zip', 'safety'], ['holiday.zip', 'photos']);
for (const [name, content] of before) folder.set(name, content);

const g = globalThis as any;
if (platform === 'browser') {
  const handle = {
    name: 'Backups',
    async queryPermission() { return 'granted'; },
    async getFileHandle(name: string) {
      return { async createWritable() { return { async write(d: Uint8Array) { folder.set(name, text(d)); }, async close() {} }; } };
    },
    async *entries() { for (const name of folder.keys()) yield [name, { kind: 'file' }]; },
    async removeEntry(name: string) { deleted.push(name); folder.delete(name); },
  };
  const later = (req: any, result: unknown) => { queueMicrotask(() => { req.result = result; req.onsuccess?.(); }); return req; };
  const db = { transaction: () => ({ objectStore: () => ({ get: () => later({}, handle) }) }) };
  g.window = { showDirectoryPicker() {} };
  g.indexedDB = { open: () => later({}, db) };
} else if (platform === 'desktop') {
  const name = (path: string) => path.slice('/Users/me/Backups/'.length);
  g.window = {
    __TAURI__: {
      fs: {
        async writeFile(path: string, d: Uint8Array) { folder.set(name(path), text(d)); },
        async readDir() { return [...folder.keys()].map((n) => ({ name: n, isFile: true })); },
        async remove(path: string) { deleted.push(name(path)); folder.delete(name(path)); },
      },
    },
  };
} else {
  class Directory {
    constructor(..._parts: unknown[]) {}
    get exists() { return true; }
    create() {}
    list() { return [...folder.keys()].map((n) => new File(this, n)); }
  }
  class File {
    name: string;
    constructor(_dir: unknown, name: string) { this.name = name; }
    get exists() { return folder.has(this.name); }
    delete() { deleted.push(this.name); folder.delete(this.name); }
    create() { folder.set(this.name, ''); }
    writeSync(d: Uint8Array) { folder.set(this.name, text(d)); }
  }
  g.__expoFileSystem = { Directory, File, Paths: { document: '/Documents' } };
}

const io = platform === 'native' ? await import('../src/lib/backupIO.ts') : await import('../src/lib/backupIO.web.ts');
const { backupFileName } = await import('../src/data/backup.ts');
if (platform === 'desktop') (await import('../src/data/local.ts')).localStore.setValue('backupDir', '/Users/me/Backups');

eq(`${platform}: the folder kind`, io.folderKind, { browser: 'browser', desktop: 'desktop', native: 'fixed' }[platform]);
eq(`${platform}: starts with 40 automatic backups and 3 other files`, folder.size, 43);

// Today's automatic backup, then the next 5 days' ones.
const days = [7, 8, 9, 10, 11, 12].map((d) => new Date(2026, 11, d, 8, 15, 0));
for (const d of days) {
  const res = await io.writeToBackupFolder(bytes(`backup of ${d.getDate()}`), backupFileName('auto', d));
  if (!res.ok) { fails++; console.log(`✗ ${platform}: writing the backup of ${d.getDate()} failed: ${res.reason}`); }
}

eq(`${platform}: nothing was deleted`, deleted, []);
eq(`${platform}: every file that was there is still there, unchanged`, before.filter(([n, c]) => folder.get(n) !== c).map(([n]) => n), []);
eq(`${platform}: the 6 new backups were added (49 files in all)`, [folder.size, days.map((d) => folder.get(backupFileName('auto', d)))],
  [49, days.map((d) => `backup of ${d.getDate()}`)]);
eq(`${platform}: a backup is named after its day and second`, backupFileName('auto', days[0]), 'blau-notes-auto-2026-12-07-081500.zip');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
