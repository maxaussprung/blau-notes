/**
 * The backup before a new app version's first start (startPreUpdateBackup in src/data/backup.ts), run against the
 * real web/desktop backupIO (src/lib/backupIO.web.ts) on an in-memory IndexedDB and backup folder:
 * when it backs up, where the copy goes, that it holds the notes as they were when loaded, that the copy kept in
 * the app restores, and that a failed write is retried at the next start.
 *
 *   npm run test:preupdate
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

// ---------- a tiny in-memory IndexedDB (only what backupIO.web.ts uses) ----------
const kv = new Map<string, unknown>();
let failWrites = false;
const later = (fn: () => void) => setTimeout(fn, 0);
const db = {
  transaction: (_name: string, _mode?: string) => {
    const tx: any = {
      objectStore: () => ({
        get: (key: string) => {
          const req: any = {};
          later(() => {
            req.result = kv.get(key);
            req.onsuccess?.();
          });
          return req;
        },
        put: (value: unknown, key: string) => {
          later(() => {
            if (failWrites) {
              tx.error = new Error('QuotaExceededError');
              tx.onerror?.();
              return;
            }
            kv.set(key, value);
            tx.oncomplete?.();
          });
        },
      }),
    };
    return tx;
  },
};
const g = globalThis as any;
g.indexedDB = {
  open: () => {
    const req: any = { result: { ...db, createObjectStore() {} } };
    later(() => req.onsuccess?.());
    return req;
  },
};
g.window = { showDirectoryPicker() {} }; // a Chromium browser: folders possible, none chosen yet
// "Replace" first saves the current notes; without a folder the browser downloads them.
const downloads: string[] = [];
g.document = { createElement: () => ({ click(this: { download: string }) { downloads.push(this.download); } }) };
URL.createObjectURL = () => 'blob:x';

// ---------- a backup folder (Chromium folder handle) ----------
const folder = new Map<string, Uint8Array>();
const handle = {
  name: 'Backups',
  async queryPermission() {
    return 'granted';
  },
  async getFileHandle(name: string) {
    return {
      async createWritable() {
        return { async write(d: Uint8Array) { folder.set(name, d); }, async close() {} };
      },
    };
  },
};

g.__backupIO = await import('../src/lib/backupIO.web.ts');
const B = await import('../src/data/backup.ts');
const { deviceStore, localStore } = await import('../src/data/local.ts');
const { store } = await import('../src/data/store.ts');
const M = await import('../src/data/model.ts');
const { readBackupFile } = await import('../src/lib/backupZip.ts');

eq('the browser has folders, but none is chosen', g.__backupIO.folderKind, 'browser');

// ---------- the rule ----------
eq('first install (nothing recorded, no notes): no backup', B.preUpdateBackupNeeded(undefined, '0.1.5', false), false);
eq('same version: no backup', B.preUpdateBackupNeeded('0.1.5', '0.1.5', true), false);
eq('new version with notes: backup', B.preUpdateBackupNeeded('0.1.5', '0.1.6', true), true);
eq('an older version (downgrade) also counts', B.preUpdateBackupNeeded('0.1.6', '0.1.5', true), true);
eq('notes from before versions were recorded: backup', B.preUpdateBackupNeeded(undefined, '0.1.6', true), true);
eq('new version, but no notes: nothing to keep', B.preUpdateBackupNeeded('0.1.5', '0.1.6', false), false);
eq('unknown current version: never', B.preUpdateBackupNeeded('0.1.5', '', true), false);

// ---------- first install ----------
await B.startPreUpdateBackup('0.1.5', 0);
eq('first install: the version is recorded', localStore.getValue('lastVersion'), '0.1.5');
eq('first install: no copy', [kv.has('preUpdateCopy'), localStore.getValue('preUpdateCopyAt')], [false, undefined]);

// Some notes.
const { rootPageId } = M.createSpace('Recipes');
const keep = M.addBlock(rootPageId, null, { text: 'Pancakes' });
await B.startPreUpdateBackup('0.1.5', 0);
eq('same version again: still no copy', kv.has('preUpdateCopy'), false);

// ---------- an update, no backup folder: the copy goes into the app's storage ----------
const run = B.startPreUpdateBackup('0.1.6', 0);
// Changed right after loading (a repair, sync…): the copy must hold the notes as they were before.
M.updateBlock(keep, { text: 'Pancakes (changed by the new version)' });
await run;
eq('update: the new version is recorded', localStore.getValue('lastVersion'), '0.1.6');
eq('update: a copy is kept in the app', [kv.get('preUpdateCopy') instanceof Uint8Array, localStore.getValue('preUpdateCopyVersion')], [true, '0.1.6']);
eq('update: no folder, so no file', folder.size, 0);
const text = await B.readPreUpdateCopy();
const parsed = text ? B.parseBackup(text) : { ok: false as const, error: 'no copy' };
eq('the copy reads like any backup', parsed.ok, true);
if (parsed.ok) {
  eq('the copy holds the notes from before the start', parsed.backup.tables.blocks?.[keep]?.text, 'Pancakes');
  eq('the copy lists the space', parsed.summary.spaces, ['Recipes']);
  // Restore with "replace": the notes become exactly the copy again.
  M.trashBlock(keep);
  await B.importBackup(parsed.backup, 'replace');
  eq('replacing first saved the current notes', downloads.length, 1);
  eq('restoring the copy brings the notes back', [store.getCell('blocks', keep, 'text'), store.getCell('blocks', keep, 'trashedAt')], ['Pancakes', 0]);
}

// ---------- the next update replaces the copy in the app ----------
M.updateBlock(keep, { text: 'Waffles' });
await B.startPreUpdateBackup('0.1.7', 0);
const second = await B.readPreUpdateCopy();
eq('next update: only the newest copy is kept, with the newest notes', second && B.parseBackup(second).ok && (B.parseBackup(second) as any).backup.tables.blocks[keep].text, 'Waffles');
eq('next update: it says which version it was made for', localStore.getValue('preUpdateCopyVersion'), '0.1.7');

// ---------- writing fails: nothing recorded, the next start tries again, the app is not blocked ----------
failWrites = true;
let rejected = false;
await B.startPreUpdateBackup('0.1.8', 0).catch(() => (rejected = true));
eq('a failed copy is reported to the caller', rejected, true);
eq('a failed copy leaves the old version recorded', localStore.getValue('lastVersion'), '0.1.7');
failWrites = false;
await B.startPreUpdateBackup('0.1.8', 0);
eq('the next start tries again and succeeds', [localStore.getValue('lastVersion'), localStore.getValue('preUpdateCopyVersion')], ['0.1.8', '0.1.8']);

// ---------- with a backup folder: the copy is a file there, next to the others, nothing deleted ----------
kv.set('backupDir', handle);
deviceStore.setValue('backupDirLabel', 'Backups');
folder.set('notit-My-notes-auto-2026-12-01-080000.zip', new Uint8Array([1, 2, 3]));
const copyAt = localStore.getValue('preUpdateCopyAt');
await B.startPreUpdateBackup('0.2.0', 0);
const names = [...folder.keys()].sort();
eq('folder: a file named after the version, the old file untouched', [names.length, /^notit-My-notes-before-0\.2\.0-\d{4}-\d\d-\d\d-\d{6}\.zip$/.test(names[1]), [...folder.get(names[0])!]], [2, true, [1, 2, 3]]);
eq('folder: the file is a normal backup', B.parseBackup(readBackupFile(folder.get(names[1])!)).ok, true);
eq('folder: counts as the last backup', [deviceStore.getValue('lastBackupLocation'), localStore.getValue('lastVersion')], ['Backups', '0.2.0']);
eq('folder: the copy in the app is left as it was', localStore.getValue('preUpdateCopyAt'), copyAt);
eq('a version with odd characters makes a safe file name', B.backupFileName(`before-${'1.0.0+build/7'.replace(/[^\w.-]/g, '-')}`, new Date(2026, 11, 7, 8, 15)), 'notit-My-notes-before-1.0.0-build-7-2026-12-07-081500.zip');

// ---------- an install from before versions were recorded ----------
localStore.delValue('lastVersion');
folder.clear();
await B.startPreUpdateBackup('0.2.1', 0);
eq('notes but no version recorded: backed up too', [folder.size, localStore.getValue('lastVersion')], [1, '0.2.1']);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
