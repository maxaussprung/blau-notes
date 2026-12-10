/**
 * Notebooks (src/data/notebooks.ts, src/data/notebookActions.ts, src/lib/notebookWindows.ts): the list of notebooks
 * on this device, which one a window opens, names, file names, the device settings that moved out of "My notes";
 * each notebook's storage on its own (the real src/data/persist.web.ts and TinyBase's IndexedDB persister on an
 * in-memory IndexedDB), its own unsaved-edits journal, backups of every notebook with the notebook's name, a new
 * notebook's first space, deleting a notebook only after its backup, and the desktop app's window per notebook.
 *
 *   npm run test:notebooks
 */
// The model-test loader stubs TinyBase's IndexedDB persister (for check-persist.ts); this check needs the real one.
import { createIndexedDbPersister } from 'tinybase/persisters/persister-indexed-db/with-schemas';
import { installBrowserGlobals } from './olddata/fakeIndexedDb.ts';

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
g.__createIndexedDbPersister = createIndexedDbPersister;

// ---------- the browser around the app: IndexedDB, localStorage, sessionStorage, the address, the desktop app ----------

const idb = installBrowserGlobals();
const memoryStorage = () => {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    key: (i: number) => [...m.keys()][i] ?? null,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    map: m,
  };
};
const ls = memoryStorage();
const ss = memoryStorage();
g.localStorage = ls;
g.sessionStorage = ss;
const assigned: string[] = [];
g.window.location = { search: '?notebook=asked', assign: (u: string) => void assigned.push(u) };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }, configurable: true, writable: true });

// The desktop app's API, as far as notebooks use it.
const log: string[] = [];
const windows = new Map<string, any>();
let createFails = false;
let pathFails = false;
let revealFails = false;
class FakeWebviewWindow {
  handlers: Record<string, (e: any) => void> = {};
  constructor(public label: string, public opts: any) {
    log.push(`new window ${label} ${opts.url} “${opts.title}” ${opts.titleBarStyle ?? ''}`);
    setTimeout(() => {
      if (createFails) this.handlers['tauri://error']?.({ payload: 'no' });
      else {
        windows.set(label, this);
        this.handlers['tauri://created']?.({});
      }
    }, 0);
  }
  once(ev: string, h: (e: any) => void) {
    this.handlers[ev] = h;
  }
  unminimize = async () => void log.push(`unminimize ${this.label}`);
  show = async () => void log.push(`show ${this.label}`);
  setFocus = async () => void log.push(`focus ${this.label}`);
}
g.window.__TAURI__ = {
  webviewWindow: { WebviewWindow: FakeWebviewWindow },
  window: {
    Window: { getByLabel: async (label: string) => windows.get(label) ?? null },
    getCurrentWindow: () => ({ label: 'main', setTitle: async (t: string) => void log.push(`title ${t}`), onCloseRequested: async () => () => {} }),
  },
  app: { getIdentifier: async () => 'com.maxaussprung.notit' },
  path: {
    homeDir: async () => {
      if (pathFails) throw new Error('no');
      return '/Users/me';
    },
    appLocalDataDir: async () => 'C:\\Users\\me\\AppData\\Local\\com.maxaussprung.notit',
    join: async (...parts: string[]) => parts.join('/'),
  },
  opener: {
    revealItemInDir: async (p: string) => {
      if (revealFails) throw new Error('no');
      log.push(`reveal ${p}`);
    },
  },
};

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

// Loaded after the globals: TinyBase's persister and the app read `window` when they load.
const { deviceStore, localStore } = await import('@/data/local');
const N = await import('@/data/notebooks');
const A = await import('@/data/notebookActions');
const B = await import('@/data/backup');
const { seedFirstRun } = await import('@/data/firstRun');
const M = await import('@/data/model');
const { store } = await import('@/data/store');
const persist = await import('@/data/persist.web');
const W = await import('@/lib/notebookWindows');
const { readBackupFile } = await import('@/lib/backupZip');

// ---------- storage names ----------

eq('"My notes" keeps the storage the app always had', N.storageNames(N.FIRST_NOTEBOOK_ID), {
  notes: 'notit', local: 'notit-local', journalPrefix: 'notit-unsaved:', preUpdateKey: 'preUpdateCopy', sqliteFile: 'notit.db',
});
eq('another notebook: its own databases, journal, copy and file', N.storageNames('abc'), {
  notes: 'notit-nb-abc', local: 'notit-nb-abc-local', journalPrefix: 'notit-nb-abc-unsaved:', preUpdateKey: 'preUpdateCopy:abc', sqliteFile: 'notit-nb-abc.db',
});
eq('journal prefixes never overlap', ['notit-nb-abc-unsaved:x'.startsWith(N.storageNames('main').journalPrefix), 'notit-unsaved:x'.startsWith(N.storageNames('abc').journalPrefix)], [false, false]);
eq('persist.web: the first notebook’s database names', [persist.NOTES_DB, persist.LOCAL_DB], ['notit', 'notit-local']);

// ---------- the list ----------

eq('nothing yet: the name falls back to “My notes”', [N.listNotebooks(), N.currentNotebookName(), N.notebookName('main')], [[], 'My notes', '']);
N.ensureRegistry(1000);
N.ensureRegistry(2000);
eq('first start: the existing notes become “My notes”, once', N.listNotebooks(), [{ id: 'main', name: 'My notes', createdAt: 1000, order: 0 }]);

eq('a name is needed', N.checkName('   '), { error: 'Give the notebook a name.' });
eq('a name is trimmed, inner spaces collapse', N.checkName('  Work \t stuff '), { name: 'Work stuff' });
eq('60 characters are fine', 'name' in N.checkName('x'.repeat(60)), true);
eq('61 characters are too long', N.checkName('x'.repeat(61)), { error: 'That name is too long – at most 60 characters.' });
eq('names are unique, whatever the case', N.checkName('my NOTES'), { error: 'There is already a notebook called “My notes”.' });
eq('…but a notebook may keep its own name', N.checkName('my notes', 'main'), { name: 'my notes' });

const work = N.addNotebook('Work', 3000) as { id: string };
const home = N.addNotebook(' Home ', 2500) as { id: string };
eq('a bad name adds nothing', [N.addNotebook(''), N.listNotebooks().length], [{ error: 'Give the notebook a name.' }, 3]);
eq('new notebooks go to the end, in the order they were made', N.listNotebooks().map((n) => [n.name, n.order]), [['My notes', 0], ['Work', 1], ['Home', 2]]);
eq('ids are safe for database names and window labels', [work.id, home.id].every((id) => /^[a-zA-Z0-9]{10,}$/.test(id)), true);
deviceStore.setRow(N.NOTEBOOKS, 'zz', { name: 'Same order', createdAt: 1, order: 2 });
deviceStore.setRow(N.NOTEBOOKS, 'aa', { name: 'Same order too', createdAt: 1, order: 2 });
deviceStore.setRow(N.NOTEBOOKS, 'nameless', { createdAt: 5, order: 9 });
eq('ties: older first, then by id', N.listNotebooks().map((n) => n.id).slice(2), ['aa', 'zz', home.id, 'nameless']);
eq('a row without a name still has one', N.notebookName('nameless'), 'Notebook');
['zz', 'aa', 'nameless'].forEach((id) => deviceStore.delRow(N.NOTEBOOKS, id));

eq('rename: checked like a new name', N.renameNotebook(work.id, 'home'), 'There is already a notebook called “Home”.');
eq('rename: a notebook that is gone', N.renameNotebook('gone', 'X'), 'That notebook is gone.');
eq('rename: done', [N.renameNotebook(work.id, ' Work notes '), N.notebookName(work.id)], [null, 'Work notes']);

eq('which to open: the first one asked for that exists', N.chooseNotebook([null, 'gone', home.id, work.id]), home.id);
eq('which to open: none of them → the first of the list', N.chooseNotebook(['gone', undefined]), 'main');
eq('nothing opened yet', N.lastOpenedNotebook(), null);
N.rememberOpened(work.id);
eq('the notebook opened last is remembered', N.lastOpenedNotebook(), work.id);

eq('file names: letters and digits, the rest a dash', [N.fileLabel('My notes'), N.fileLabel('  Straße / Ünï: 2026! '), N.fileLabel('日記')], ['My-notes', 'Straße-Ünï-2026', '日記']);
eq('file names: nothing usable → “notebook”', N.fileLabel('/// ***'), 'notebook');
eq('file names: at most 40 characters, no dash at the end', [N.fileLabel('a'.repeat(50)).length, N.fileLabel(`${'b'.repeat(39)} c`)], [40, 'b'.repeat(39)]);

// ---------- device settings that came with "My notes" ----------

localStore.setValues({ sidebarWidth: 333, autoBackup: true, backupDir: '/old', syncServer: 'https://x' });
deviceStore.setValue('backupDir', '/device');
N.adoptDeviceValues(localStore);
eq('device values move out of “My notes”; what the device has wins; sync stays with the notebook', [deviceStore.getValue('sidebarWidth'), deviceStore.getValue('autoBackup'), deviceStore.getValue('backupDir'), deviceStore.getValue('syncServer'), deviceStore.getValue('lastAutoDay')], [333, true, '/device', undefined, undefined]);
localStore.setValue('lastAutoDay', '2026-01-01');
N.adoptDeviceValues(localStore);
eq('…only once', deviceStore.getValue('lastAutoDay'), undefined);
localStore.delValues();
['sidebarWidth', 'autoBackup', 'backupDir'].forEach((k) => deviceStore.delValue(k));

// ---------- each notebook's storage ----------

const device = await persist.startDevicePersistence();
await device.flush();
eq('the list of notebooks is saved in its own database', Object.keys(idb.dump()).includes('notit-notebooks'), true);

// Another window adds a notebook while this one saves something else: neither write loses the other's.
{
  const { createMergeableStore } = await import('tinybase');
  const other = createMergeableStore();
  // The other window saves its new notebook the plain way, without looking first.
  const otherPersister = createIndexedDbPersister(other as any, 'notit-notebooks');
  await otherPersister.load();
  other.setRow(N.NOTEBOOKS, 'fromOther', { name: 'From the other window', createdAt: 9, order: 5 });
  await otherPersister.save();
  deviceStore.setValue('sidebarWidth', 300); // saved here before this window has looked at the other's save
  await device.flush();
  await otherPersister.load();
  eq('two windows writing the list at once: both changes are kept', [N.hasNotebook('fromOther'), other.getValue('sidebarWidth'), other.hasRow(N.NOTEBOOKS, 'fromOther')], [true, 300, true]);
  other.delRow(N.NOTEBOOKS, 'fromOther');
  await otherPersister.save();
  await tick(1200); // this window looks once a second
  eq('…and a window sees another one’s change on its own', N.hasNotebook('fromOther'), false);
  otherPersister.destroy();
  deviceStore.delValue('sidebarWidth');
  await device.flush();
}

N.setCurrentNotebook('main');
let p = await persist.startPersistence();
eq('a new notebook has no notes yet', store.getRowCount('spaces'), 0);
seedFirstRun();
eq('“My notes” starts with the welcome space', M.liveSpaceIds().map((id) => M.getPage(String(store.getCell('spaces', id, 'rootPageId')))?.title), ['My Space']);
localStore.setValue('syncUser', 'me');
await persist.saveNow();
p.destroy();

N.setCurrentNotebook(work.id);
store.setMergeableContent([[{}, '', 0], [{}, '', 0]] as any);
localStore.delValues();
p = await persist.startPersistence();
eq('another notebook opens empty, with its own settings', [store.getRowCount('spaces'), localStore.getValue('syncUser')], [0, undefined]);
eq('a new notebook starts with one space named after it, no welcome tour', [seedFirstRun(), M.liveSpaceIds().map((id) => M.getPage(String(store.getCell('spaces', id, 'rootPageId')))?.title), store.getRowCount('blocks'), localStore.getValue('pristine')].slice(1), [['Work notes'], 0, true]);
eq('seeding again does nothing', seedFirstRun(), undefined);
const workRoot = String(store.getCell('spaces', M.liveSpaceIds()[0], 'rootPageId'));
M.addBlock(workRoot, undefined, { type: 'text', text: 'work only' });
M.addSubpage(workRoot, undefined, 'Plans');
await persist.saveNow();
// An edit whose save never finished (the page went away): kept in this notebook's journal.
const journalKeys = () => [...ls.map.keys()].sort();
ls.setItem(`${N.storageNames(work.id).journalPrefix}left`, '[]');
p.destroy();
eq('the dbs on this device', Object.keys(idb.dump()).filter((n) => n.startsWith('notit')), ['notit', 'notit-local', `notit-nb-${work.id}`, `notit-nb-${work.id}-local`, 'notit-notebooks']);

const mainTables = await persist.readNotebookTables('main');
const workTables = await persist.readNotebookTables(work.id);
const texts = (t: any) => Object.values(t?.blocks ?? {}).map((b: any) => b.text);
eq('edits stay in their notebook', [texts(mainTables).includes('work only'), texts(workTables)], [false, ['work only', '']]);
eq('a notebook never opened reads as empty', await persist.readNotebookTables('never'), {});

// Back in "My notes": its journal only.
N.setCurrentNotebook('main');
store.setMergeableContent([[{}, '', 0], [{}, '', 0]] as any);
localStore.delValues();
p = await persist.startPersistence();
eq('“My notes” again: its notes and settings', [M.liveSpaceIds().length, localStore.getValue('syncUser')], [1, 'me']);
eq('another notebook’s journal waits for that notebook', journalKeys().includes(`notit-nb-${work.id}-unsaved:left`), true);

// Two windows of the same notebook: a save never puts older text back over what the other window saved, and what one
// window saves shows up in the other – merged by stamp, never loaded over newer typing.
{
  const { createMergeableStore } = await import('tinybase');
  const mainRoot = String(store.getCell('spaces', M.liveSpaceIds()[0], 'rootPageId'));
  const typedHere = M.addBlock(mainRoot, undefined, { type: 'text', text: 'typed here' });
  await persist.saveNow();
  const other = createMergeableStore();
  // The other window saves the plain way (TinyBase's own save), as a window of an older version would.
  const otherPersister = createIndexedDbPersister(other as any, 'notit');
  await otherPersister.load();
  other.setCell('blocks', typedHere, 'text', 'typed here, then more in the other window');
  await otherPersister.save();
  // This window hasn't looked yet and keeps typing in another block: its save must not write its older copy of the first.
  const second = M.addBlock(mainRoot, undefined, { type: 'text', text: 'second block' });
  await persist.saveNow();
  const saved = await persist.readNotebookTables('main');
  eq('two windows: a save keeps the other window’s newer text', [saved?.blocks?.[typedHere]?.text, saved?.blocks?.[second]?.text], ['typed here, then more in the other window', 'second block']);
  eq('two windows: and this window has it too', store.getCell('blocks', typedHere, 'text'), 'typed here, then more in the other window');
  // The other window's next edit arrives on its own, within a second.
  await otherPersister.load();
  other.setCell('blocks', second, 'text', 'second block, edited there');
  await otherPersister.save();
  store.setCell('blocks', typedHere, 'text', 'typed here, then more in the other window, and here');
  await tick(1200);
  eq('two windows: the other one’s edit shows up here, this window’s newer typing stays', [store.getCell('blocks', second, 'text'), store.getCell('blocks', typedHere, 'text')], ['second block, edited there', 'typed here, then more in the other window, and here']);
  otherPersister.destroy();
}

// ---------- backups of every notebook ----------

const written: [string, string][] = [];
g.__backupIO = {
  writeToBackupFolder: async (bytes: Uint8Array, name: string) => {
    written.push([name, readBackupFile(bytes)]);
    return { ok: true, location: 'Backups' };
  },
};
N.setNotebookStorage({ read: persist.readNotebookTables, remove: persist.removeNotebookStorage, write: persist.writeNotebookContent });
const res = await B.backUpNow();
const titles = (json: string) => Object.values(JSON.parse(json).tables.pages).map((x: any) => x.title).sort();
eq('Back up now: every notebook with notes, one file each, named after it (Home has none yet)', [res, written.map(([n]) => n.replace(/\d{4}-\d\d-\d\d-\d{6}/, 'DATE'))], [
  { ok: true, location: 'Backups' },
  ['notit-My-notes-auto-DATE.zip', 'notit-Work-notes-auto-DATE.zip'],
]);
eq('…each file holds its own notebook', written.map(([, json]) => titles(json)), [['Getting started', 'My Space'], ['Plans', 'Work notes']]);
eq('…and counts as the last backup of this device', [deviceStore.getValue('lastBackupLocation'), deviceStore.getValue('backupDue')], ['Backups', false]);
written.length = 0;
N.setNotebookStorage({ read: async (id) => (id === work.id ? null : persist.readNotebookTables(id)), remove: persist.removeNotebookStorage, write: persist.writeNotebookContent });
await B.backUpNow();
eq('a notebook that can’t be read is left out (the open one is always written)', written.map(([n]) => n.slice(0, 20)), ['notit-My-notes-auto-']);
g.__backupIO.writeToBackupFolder = async () => ({ ok: false, reason: 'gone' });
eq('a failed write stops and leaves it due', [await B.backUpNow(), deviceStore.getValue('backupDue')], [{ ok: false, reason: 'gone' }, true]);
N.setNotebookStorage({ read: persist.readNotebookTables, remove: persist.removeNotebookStorage, write: persist.writeNotebookContent });

// A notebook that came from sync: its notes are written into its own storage before it is first opened.
{
  const notes = (await import('tinybase')).createMergeableStore();
  notes.setRow('pages', 'synced-root', { spaceId: 's', parentBlockId: '', title: 'From sync', createdAt: 1, updatedAt: 1 });
  await persist.writeNotebookContent('fromsync', notes.getMergeableContent());
  const back = await persist.readNotebookTables('fromsync');
  eq('written notebook storage reads back', back?.pages?.['synced-root']?.title, 'From sync');
  eq('…in its own database', Object.keys(idb.dump()).includes('notit-nb-fromsync'), true);
  await persist.removeNotebookStorage('fromsync');
}

// The copy before an update: one per notebook.
const kept: string[] = [];
g.__backupIO.keepPreUpdateCopy = async (_d: Uint8Array, key: string) => (kept.push(key), { ok: true, location: 'app' });
g.__backupIO.backupFolderReady = async () => false;
g.__backupIO.readPreUpdateCopy = async (key: string) => (kept.push(`read ${key}`), null);
localStore.setValue('lastVersion', '0.0.1');
await B.startPreUpdateBackup('0.0.2', 0);
N.setCurrentNotebook(work.id);
await B.readPreUpdateCopy();
N.setCurrentNotebook('main');
eq('the copy before an update is kept per notebook', kept, ['preUpdateCopy', `read preUpdateCopy:${work.id}`]);

// ---------- switching, new, delete ----------

const opened: string[] = [];
let left = 0;
let saved = 0;
A.setNotebookApp({
  open: async (id) => void opened.push(id),
  leave: () => void left++,
  saveDevice: async () => void saved++,
  wait: async () => {},
});
await A.switchNotebook('main');
await A.switchNotebook('gone');
eq('switching to the open notebook or one that is gone does nothing', opened, []);
await A.switchNotebook(home.id);
eq('switching opens it and remembers it', [opened, N.lastOpenedNotebook()], [[home.id], home.id]);
eq('New notebook… with a bad name says what’s wrong', await A.createNotebook('work NOTES'), 'There is already a notebook called “Work notes”.');
eq('New notebook… adds it and opens it', [await A.createNotebook('Travel'), opened.length, N.notebookName(opened[1])], [null, 2, 'Travel']);
const travel = opened[1];

eq('pages in a notebook: the open one', await A.notebookPageCount('main'), 2);
eq('pages in a notebook: another one, from its storage', await A.notebookPageCount(work.id), 2);
N.setNotebookStorage({ read: async () => { throw new Error('x'); }, remove: persist.removeNotebookStorage, write: persist.writeNotebookContent });
eq('pages in a notebook: unreadable', await A.notebookPageCount(work.id), null);
eq('the question names the pages', [A.deleteQuestion('Work', 12), A.deleteQuestion('Work', 1), A.deleteQuestion('Work', null)], [
  '“Work” and all its 12 pages will be deleted from this device. A backup of it is saved first, so you can import it again later.',
  '“Work” and its 1 page will be deleted from this device. A backup of it is saved first, so you can import it again later.',
  '“Work” will be deleted from this device. A backup of it is saved first, so you can import it again later.',
]);
eq('delete: unreadable → nothing deleted', [await A.deleteNotebook(work.id), N.hasNotebook(work.id)], [{ ok: false, error: '“Work notes” couldn’t be read, so it wasn’t deleted.' }, true]);
N.setNotebookStorage({ read: persist.readNotebookTables, remove: persist.removeNotebookStorage, write: persist.writeNotebookContent });
eq('delete: a notebook that is gone', await A.deleteNotebook('gone'), { ok: false, error: 'That notebook is already gone.' });

const safety: string[] = [];
g.__backupIO.saveSafetyBackup = async () => ({ ok: false, reason: 'cancelled' });
eq('delete: no backup → nothing deleted', [await A.deleteNotebook(work.id), N.hasNotebook(work.id), Object.keys(idb.dump()).includes(`notit-nb-${work.id}`)], [
  { ok: false, error: 'The backup of “Work notes” couldn’t be saved, so nothing was deleted.' }, true, true,
]);
g.__backupIO.saveSafetyBackup = async () => {
  throw new Error('disk full');
};
eq('delete: a backup that crashes → nothing deleted', [(await A.deleteNotebook(work.id)).ok, N.hasNotebook(work.id)], [false, true]);
g.__backupIO.saveSafetyBackup = async (bytes: Uint8Array, name: string) => {
  safety.push(name.replace(/\d{4}-\d\d-\d\d-\d{6}/, 'DATE'), titles(readBackupFile(bytes)).join(', '));
  return { ok: true, location: `Downloads/${name}` };
};

// Another window shows Work: it notices when Work goes (and this window doesn't, while it deletes).
const gone: string[] = [];
N.setCurrentNotebook(work.id);
const stopWatching = A.watchOpenNotebookRemoved(() => void gone.push('work window'));
const waited: number[] = [];
A.setNotebookApp({ wait: async (ms) => void waited.push(ms) });
N.setCurrentNotebook(work.id);
// (seen from the Work window: removed by another window)
deviceStore.delRow(N.NOTEBOOKS, work.id);
eq('a window whose notebook was deleted elsewhere is told', gone, ['work window']);
deviceStore.setRow(N.NOTEBOOKS, work.id, { name: 'Work notes', createdAt: 3000, order: 1 });
N.setCurrentNotebook('main');
gone.length = 0;
stopWatching();
const stopWatchingHere = A.watchOpenNotebookRemoved(() => void gone.push('main window'));
ls.setItem(`${N.storageNames(work.id).journalPrefix}left`, '[]');
const del = await A.deleteNotebook(work.id);
eq('delete another notebook: backed up first, then gone with its data', [
  del.ok, safety, N.hasNotebook(work.id), saved > 0, waited, Object.keys(idb.dump()).filter((n) => n.includes(work.id)), journalKeys().some((k) => k.includes(work.id)),
], [true, ['notit-Work-notes-before-delete-DATE.zip', 'Plans, Work notes'], false, true, [A.LEAVE_WAIT_MS], [], false]);
eq('…the window deleting it isn’t surprised; nothing else was opened', [gone, opened.length, A.deletingNotebook()], [[], 2, '']);

// Delete the open one: it stops saving, its data goes, another notebook opens.
N.setCurrentNotebook(travel);
eq('delete the open one', [(await A.deleteNotebook(travel)).ok, left, opened.at(-1), N.hasNotebook(travel)], [true, 1, 'main', false]);
N.setCurrentNotebook('main');
stopWatchingHere();

// Never the last one.
await A.deleteNotebook(home.id);
eq('only “My notes” is left', N.listNotebooks().map((n) => n.name), ['My notes']);
eq('the last notebook can’t be deleted', [await A.deleteNotebook('main'), N.removeNotebook('main')], [{ ok: false, error: 'The last notebook can’t be deleted.' }, false]);
N.rememberOpened('main');
const extra = N.addNotebook('Extra') as { id: string };
N.rememberOpened(extra.id);
eq('taking the last-opened notebook off the list points it at the first', [N.removeNotebook(extra.id), N.lastOpenedNotebook(), N.removeNotebook('gone')], [true, 'main', false]);

p.destroy();
device.destroy();

// ---------- windows (desktop app) ----------

eq('the window wants the notebook in its address, then the one it showed', W.wantedByWindow(), ['asked', null]);
W.setWindowNotebook('nb1');
eq('…which it remembers for a reload', W.wantedByWindow(), ['asked', 'nb1']);
W.reloadInto('nb2');
eq('switching reloads the page at its start, in the other notebook', [assigned, ss.getItem('notit-window-notebook')], [['/'], 'nb2']);
W.setWindowTitle('Work');
await tick();
eq('the window title is the notebook’s name', log.splice(0), ['title Work']);
eq('the desktop app can open windows', W.canOpenWindows, true);
await W.openNotebookWindow('abc', 'Work');
eq('a new window for the notebook, titled with its name, opening it', log.splice(0), ['new window nb-abc /?notebook=abc “Work” overlay']);
await W.openNotebookWindow('abc', 'Work');
eq('open again: its window comes to the front', log.splice(0), ['unminimize nb-abc', 'show nb-abc', 'focus nb-abc']);
createFails = true;
let failed = false;
await W.openNotebookWindow('def', 'Home').catch(() => (failed = true));
eq('a window that can’t be made is reported', failed, true);
log.length = 0;

eq('data folder (macOS): the web view’s folder', await W.storageFolder(), '/Users/me/Library/WebKit/com.maxaussprung.notit');
g.navigator.userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
eq('data folder (Windows): EBWebView under the app’s local data', await W.storageFolder(), 'C:\\Users\\me\\AppData\\Local\\com.maxaussprung.notit/EBWebView');
g.navigator.userAgent = 'Mozilla/5.0 (X11; Linux x86_64)';
eq('data folder (Linux): the app’s local data', await W.storageFolder(), 'C:\\Users\\me\\AppData\\Local\\com.maxaussprung.notit');
g.navigator.userAgent = 'Mozilla/5.0 (Macintosh)';
pathFails = true;
eq('data folder: unknown when the app can’t say', await W.storageFolder(), null);
eq('show the folder', [await W.revealFolder('/x'), log.splice(0)], [true, ['reveal /x']]);
revealFails = true;
eq('show the folder: fails quietly', await W.revealFolder('/x'), false);
delete g.window.__TAURI__.opener;
eq('show the folder: not without the desktop app', await W.revealFolder('/x'), false);

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
