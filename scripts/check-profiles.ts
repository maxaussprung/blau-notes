/**
 * Profiles (src/data/profiles.ts, src/data/profileActions.ts, src/lib/profileWindows.ts): the list of profiles
 * on this device, which one a window opens, names, colours, file names, the device settings that moved out of
 * "My notes", the windows open at quit; each profile's storage on its own (the real src/data/persist.web.ts and
 * TinyBase's IndexedDB persister on an in-memory IndexedDB), its own unsaved-edits journal, backups of every profile
 * with the profile's name, a new profile's first space, Open / Add / Delete (only after its backup), the synced
 * profile replacing this one's notes, and the desktop app's window per profile.
 *
 *   npm run test:profiles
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
g.window.location = { search: '?profile=asked', assign: (u: string) => void assigned.push(u) };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }, configurable: true, writable: true });

// The desktop app's API, as far as profiles use it.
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
const N = await import('@/data/profiles');
const A = await import('@/data/profileActions');
const B = await import('@/data/backup');
const { seedFirstRun } = await import('@/data/firstRun');
const M = await import('@/data/model');
const { store } = await import('@/data/store');
const persist = await import('@/data/persist.web');
const W = await import('@/lib/profileWindows');
const { readBackupFile } = await import('@/lib/backupZip');

// ---------- storage names ----------

eq('"My notes" keeps the storage the app always had', N.storageNames(N.FIRST_PROFILE_ID), {
  notes: 'notit', local: 'notit-local', journalPrefix: 'notit-unsaved:', preUpdateKey: 'preUpdateCopy', sqliteFile: 'notit.db',
});
eq('another profile: its own databases, journal, copy and file', N.storageNames('abc'), {
  notes: 'notit-nb-abc', local: 'notit-nb-abc-local', journalPrefix: 'notit-nb-abc-unsaved:', preUpdateKey: 'preUpdateCopy:abc', sqliteFile: 'notit-nb-abc.db',
});
eq('journal prefixes never overlap', ['notit-nb-abc-unsaved:x'.startsWith(N.storageNames('main').journalPrefix), 'notit-unsaved:x'.startsWith(N.storageNames('abc').journalPrefix)], [false, false]);
eq('persist.web: the first profile’s database names', [persist.NOTES_DB, persist.LOCAL_DB], ['notit', 'notit-local']);

// ---------- the list ----------

eq('nothing yet: the name falls back to “My notes”', [N.listProfiles(), N.currentProfileName(), N.profileName('main')], [[], 'My notes', '']);
N.ensureRegistry(1000);
N.ensureRegistry(2000);
eq('first start: the existing notes become “My notes”, once', N.listProfiles(), [{ id: 'main', name: 'My notes', color: 'blue', createdAt: 1000, order: 0 }]);
eq('the storage names kept from when profiles were called notebooks', [N.PROFILES, N.DEVICE_DB], ['notebooks', 'notit-notebooks']);

eq('a name is needed', N.checkName('   '), { error: 'Give the profile a name.' });
eq('a name is trimmed, inner spaces collapse', N.checkName('  Work \t stuff '), { name: 'Work stuff' });
eq('60 characters are fine', 'name' in N.checkName('x'.repeat(60)), true);
eq('61 characters are too long', N.checkName('x'.repeat(61)), { error: 'That name is too long – at most 60 characters.' });
eq('names are unique, whatever the case', N.checkName('my NOTES'), { error: 'There’s already a profile called “My notes”.' });
eq('…but a profile may keep its own name', N.checkName('my notes', 'main'), { name: 'my notes' });

eq('the next colour: the first no profile has', N.nextProfileColor(), 'purple');
const work = N.addProfile('Work', undefined, 3000) as { id: string };
const home = N.addProfile(' Home ', 'teal', 2500) as { id: string };
eq('a new profile gets the next free colour, or the one picked', [N.profileColor(work.id), N.profileColor(home.id), N.nextProfileColor()], ['purple', 'teal', 'green']);
eq('a bad name adds nothing', [N.addProfile(''), N.listProfiles().length], [{ error: 'Give the profile a name.' }, 3]);
eq('new profiles go to the end, in the order they were made', N.listProfiles().map((n) => [n.name, n.order]), [['My notes', 0], ['Work', 1], ['Home', 2]]);
eq('ids are safe for database names and window labels', [work.id, home.id].every((id) => /^[a-zA-Z0-9]{10,}$/.test(id)), true);
deviceStore.setRow(N.PROFILES, 'zz', { name: 'Same order', createdAt: 1, order: 2 });
deviceStore.setRow(N.PROFILES, 'aa', { name: 'Same order too', createdAt: 1, order: 2 });
deviceStore.setRow(N.PROFILES, 'nameless', { createdAt: 5, order: 9 });
eq('ties: older first, then by id', N.listProfiles().map((n) => n.id).slice(2), ['aa', 'zz', home.id, 'nameless']);
eq('a row without a name still has one', N.profileName('nameless'), 'Profile');
eq('a row without a colour gets one by its place', [N.profileColor('nameless'), N.profileColor('aa')], ['purple', 'green']);
N.setProfileColor('aa', 'red');
N.setProfileColor('aa', 'sparkly' as any);
N.setProfileColor('gone', 'red');
eq('the colour can be changed, only to a palette colour, only of a profile there', [N.profileColor('aa'), N.hasProfile('gone')], ['red', false]);
for (let i = 0; i < 8; i++) deviceStore.setRow(N.PROFILES, `c${i}`, { name: `C${i}`, color: ['blue', 'purple', 'green', 'orange', 'pink', 'red', 'teal', 'yellow'][i], order: 20 + i });
eq('all colours taken: they cycle (by how many profiles there are)', N.nextProfileColor(), 'teal');
for (let i = 0; i < 8; i++) deviceStore.delRow(N.PROFILES, `c${i}`);
['zz', 'aa', 'nameless'].forEach((id) => deviceStore.delRow(N.PROFILES, id));

eq('rename: checked like a new name', N.renameProfile(work.id, 'home'), 'There’s already a profile called “Home”.');
eq('rename: a profile that is gone', N.renameProfile('gone', 'X'), 'That profile is gone.');
eq('rename: done', [N.renameProfile(work.id, ' Work notes '), N.profileName(work.id)], [null, 'Work notes']);

eq('which to open: the first one asked for that exists', N.chooseProfile([null, 'gone', home.id, work.id]), home.id);
eq('which to open: none of them → the first of the list', N.chooseProfile(['gone', undefined]), 'main');
eq('nothing used yet', N.lastUsedProfile(), null);
N.rememberUsed(work.id);
N.rememberUsed('gone');
eq('the profile used last is remembered (one that is gone isn’t)', [N.lastUsedProfile(), deviceStore.getValue('lastNotebook')], [work.id, work.id]);

// The desktop app: which window shows a profile, and which were open at quit.
N.setProfileWindow(work.id, 'main');
N.setProfileWindow(home.id, `profile-${home.id}`);
N.setProfileWindow('gone', 'x');
eq('a profile knows its window', [N.profileWindow(work.id), N.profileWindow(home.id), N.profileWindow('main'), N.hasProfile('gone')], ['main', `profile-${home.id}`, '', false]);
N.clearProfileWindow(work.id, 'another');
eq('a window closing clears only its own record', N.profileWindow(work.id), 'main');
N.clearProfileWindow(home.id, `profile-${home.id}`);
eq('…its own is cleared', N.profileWindow(home.id), '');
N.setProfileWindow(home.id, `profile-${home.id}`);
N.rememberUsed(home.id);
eq('at the start: the windows open at quit, the one used last first; their records cleared', [N.takeOpenAtQuit(), N.profileWindow(work.id), N.profileWindow(home.id)], [[home.id, work.id], '', '']);
N.setProfileWindow(work.id, 'main');
N.rememberUsed('main');
eq('…the one used last not among them: in list order', N.takeOpenAtQuit(), [work.id]);
eq('…none open: none', N.takeOpenAtQuit(), []);

eq('file names: letters and digits, the rest a dash', [N.fileLabel('My notes'), N.fileLabel('  Straße / Ünï: 2026! '), N.fileLabel('日記')], ['My-notes', 'Straße-Ünï-2026', '日記']);
eq('file names: nothing usable → “profile”', N.fileLabel('/// ***'), 'profile');
eq('file names: at most 40 characters, no dash at the end', [N.fileLabel('a'.repeat(50)).length, N.fileLabel(`${'b'.repeat(39)} c`)], [40, 'b'.repeat(39)]);

// ---------- device settings that came with "My notes" ----------

localStore.setValues({ sidebarWidth: 333, autoBackup: true, backupDir: '/old', syncServer: 'https://x' });
deviceStore.setValue('backupDir', '/device');
N.adoptDeviceValues(localStore);
eq('device values move out of “My notes”; what the device has wins; sync stays with the profile', [deviceStore.getValue('sidebarWidth'), deviceStore.getValue('autoBackup'), deviceStore.getValue('backupDir'), deviceStore.getValue('syncServer'), deviceStore.getValue('lastAutoDay')], [333, true, '/device', undefined, undefined]);
localStore.setValue('lastAutoDay', '2026-01-01');
N.adoptDeviceValues(localStore);
eq('…only once', deviceStore.getValue('lastAutoDay'), undefined);
localStore.delValues();
['sidebarWidth', 'autoBackup', 'backupDir'].forEach((k) => deviceStore.delValue(k));

// ---------- each profile's storage ----------

const device = await persist.startDevicePersistence();
await device.flush();
eq('the list of profiles is saved in its own database', Object.keys(idb.dump()).includes('notit-notebooks'), true);

// Another window adds a profile while this one saves something else: neither write loses the other's.
{
  const { createMergeableStore } = await import('tinybase');
  const other = createMergeableStore();
  // The other window saves its new profile the plain way, without looking first.
  const otherPersister = createIndexedDbPersister(other as any, 'notit-notebooks');
  await otherPersister.load();
  other.setRow(N.PROFILES, 'fromOther', { name: 'From the other window', createdAt: 9, order: 5 });
  await otherPersister.save();
  deviceStore.setValue('sidebarWidth', 300); // saved here before this window has looked at the other's save
  await device.flush();
  await otherPersister.load();
  eq('two windows writing the list at once: both changes are kept', [N.hasProfile('fromOther'), other.getValue('sidebarWidth'), other.hasRow(N.PROFILES, 'fromOther')], [true, 300, true]);
  other.delRow(N.PROFILES, 'fromOther');
  await otherPersister.save();
  await tick(1200); // this window looks once a second
  eq('…and a window sees another one’s change on its own', N.hasProfile('fromOther'), false);
  otherPersister.destroy();
  deviceStore.delValue('sidebarWidth');
  await device.flush();
}

N.setCurrentProfile('main');
let p = await persist.startPersistence();
eq('a new profile has no notes yet', store.getRowCount('spaces'), 0);
seedFirstRun();
eq('“My notes” starts with the welcome space', M.liveSpaceIds().map((id) => M.getPage(String(store.getCell('spaces', id, 'rootPageId')))?.title), ['My Space']);
localStore.setValue('syncUser', 'me');
await persist.saveNow();
p.destroy();

N.setCurrentProfile(work.id);
store.setMergeableContent([[{}, '', 0], [{}, '', 0]] as any);
localStore.delValues();
p = await persist.startPersistence();
eq('another profile opens empty, with its own settings', [store.getRowCount('spaces'), localStore.getValue('syncUser')], [0, undefined]);
eq('a new profile starts with one space named after it, no welcome tour', [seedFirstRun(), M.liveSpaceIds().map((id) => M.getPage(String(store.getCell('spaces', id, 'rootPageId')))?.title), store.getRowCount('blocks'), localStore.getValue('pristine')].slice(1), [['Work notes'], 0, true]);
eq('seeding again does nothing', seedFirstRun(), undefined);
const workRoot = String(store.getCell('spaces', M.liveSpaceIds()[0], 'rootPageId'));
M.addBlock(workRoot, undefined, { type: 'text', text: 'work only' });
M.addSubpage(workRoot, undefined, 'Plans');
await persist.saveNow();
// An edit whose save never finished (the page went away): kept in this profile's journal.
const journalKeys = () => [...ls.map.keys()].sort();
ls.setItem(`${N.storageNames(work.id).journalPrefix}left`, '[]');
p.destroy();
eq('the dbs on this device', Object.keys(idb.dump()).filter((n) => n.startsWith('notit')), ['notit', 'notit-local', `notit-nb-${work.id}`, `notit-nb-${work.id}-local`, 'notit-notebooks']);

const mainTables = await persist.readProfileTables('main');
const workTables = await persist.readProfileTables(work.id);
const texts = (t: any) => Object.values(t?.blocks ?? {}).map((b: any) => b.text);
eq('edits stay in their profile', [texts(mainTables).includes('work only'), texts(workTables)], [false, ['work only', '']]);
eq('a profile never opened reads as empty', await persist.readProfileTables('never'), {});

// Back in "My notes": its journal only.
N.setCurrentProfile('main');
store.setMergeableContent([[{}, '', 0], [{}, '', 0]] as any);
localStore.delValues();
p = await persist.startPersistence();
eq('“My notes” again: its notes and settings', [M.liveSpaceIds().length, localStore.getValue('syncUser')], [1, 'me']);
eq('another profile’s journal waits for that profile', journalKeys().includes(`notit-nb-${work.id}-unsaved:left`), true);

// Two windows of the same profile: a save never puts older text back over what the other window saved, and what one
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
  const saved = await persist.readProfileTables('main');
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

// ---------- backups of every profile ----------

const written: [string, string][] = [];
g.__backupIO = {
  writeToBackupFolder: async (bytes: Uint8Array, name: string) => {
    written.push([name, readBackupFile(bytes)]);
    return { ok: true, location: 'Backups' };
  },
};
N.setProfileStorage({ read: persist.readProfileTables, remove: persist.removeProfileStorage, write: persist.writeProfileContent });
const res = await B.backUpNow();
const titles = (json: string) => Object.values(JSON.parse(json).tables.pages).map((x: any) => x.title).sort();
eq('Back up now: every profile with notes, one file each, named after it (Home has none yet)', [res, written.map(([n]) => n.replace(/\d{4}-\d\d-\d\d-\d{6}/, 'DATE'))], [
  { ok: true, location: 'Backups' },
  ['notit-My-notes-auto-DATE.zip', 'notit-Work-notes-auto-DATE.zip'],
]);
eq('…each file holds its own profile', written.map(([, json]) => titles(json)), [['Getting started', 'My Space'], ['Plans', 'Work notes']]);
eq('…and counts as the last backup of this device', [deviceStore.getValue('lastBackupLocation'), deviceStore.getValue('backupDue')], ['Backups', false]);
written.length = 0;
N.setProfileStorage({ read: async (id) => (id === work.id ? null : persist.readProfileTables(id)), remove: persist.removeProfileStorage, write: persist.writeProfileContent });
await B.backUpNow();
eq('a profile that can’t be read is left out (the open one is always written)', written.map(([n]) => n.slice(0, 20)), ['notit-My-notes-auto-']);
g.__backupIO.writeToBackupFolder = async () => ({ ok: false, reason: 'gone' });
eq('a failed write stops and leaves it due', [await B.backUpNow(), deviceStore.getValue('backupDue')], [{ ok: false, reason: 'gone' }, true]);
N.setProfileStorage({ read: persist.readProfileTables, remove: persist.removeProfileStorage, write: persist.writeProfileContent });

// The synced profile in place of a profile's notes: written over what was saved, its journals dropped.
{
  const { createMergeableStore } = await import('tinybase');
  const before = createMergeableStore();
  before.setRow('pages', 'old-root', { spaceId: 's', parentBlockId: '', title: 'Mine', createdAt: 1, updatedAt: 1 });
  await persist.writeProfileContent('fromsync', before.getMergeableContent());
  ls.setItem(`${N.storageNames('fromsync').journalPrefix}left`, '[]');
  const notes = createMergeableStore();
  notes.setRow('pages', 'synced-root', { spaceId: 's', parentBlockId: '', title: 'From sync', createdAt: 1, updatedAt: 1 });
  await persist.writeProfileContent('fromsync', notes.getMergeableContent());
  const back = await persist.readProfileTables('fromsync');
  eq('written profile storage reads back, in place of what was there', Object.values(back?.pages ?? {}).map((x: any) => x.title), ['From sync']);
  eq('…in its own database; its journals are gone', [Object.keys(idb.dump()).includes('notit-nb-fromsync'), journalKeys().some((k) => k.includes('fromsync'))], [true, false]);
  await persist.removeProfileStorage('fromsync');
}

// The copy before an update: one per profile.
const kept: string[] = [];
g.__backupIO.keepPreUpdateCopy = async (_d: Uint8Array, key: string) => (kept.push(key), { ok: true, location: 'app' });
g.__backupIO.backupFolderReady = async () => false;
g.__backupIO.readPreUpdateCopy = async (key: string) => (kept.push(`read ${key}`), null);
localStore.setValue('lastVersion', '0.0.1');
await B.startPreUpdateBackup('0.0.2', 0);
N.setCurrentProfile(work.id);
await B.readPreUpdateCopy();
N.setCurrentProfile('main');
eq('the copy before an update is kept per profile', kept, ['preUpdateCopy', `read preUpdateCopy:${work.id}`]);

// ---------- Open, Add, Delete ----------

const opened: [string, string | undefined][] = [];
const windowsOpened: string[] = [];
let left = 0;
let saved = 0;
let closes = false;
A.setProfileApp({
  open: async (id, path) => void opened.push([id, path]),
  leave: () => void left++,
  saveDevice: async () => void saved++,
  openWindow: async (id) => void windowsOpened.push(`${id} saved:${saved}`),
  closeWindow: async () => closes,
});
await A.openProfile('gone');
eq('Open: a profile that is gone opens nothing', windowsOpened, []);
await A.openProfile(home.id);
eq('Open: its own window', windowsOpened.splice(0), [`${home.id} saved:${saved}`]);
eq('Add profile… with a bad name says what’s wrong', await A.createProfile('work NOTES'), 'There’s already a profile called “Work notes”.');
const savedBefore = saved;
eq('Add profile… adds it, saves the list, then opens it in a new window', [await A.createProfile('Travel', 'orange'), windowsOpened.length, opened], [null, 1, []]);
const travel = windowsOpened[0].split(' ')[0];
eq('…with its name and colour; the list was saved before the window opened', [N.profileName(travel), N.profileColor(travel), windowsOpened[0].endsWith(`saved:${savedBefore + 1}`)], ['Travel', 'orange', true]);
eq('Add profile… without a colour: the next free one', [await A.createProfile('Plain'), N.profileColor(windowsOpened[1].split(' ')[0])], [null, 'green']);
const plain = windowsOpened[1].split(' ')[0];

eq('pages in a profile: the open one', await A.profilePageCount('main'), 2);
eq('pages in a profile: another one, from its storage', await A.profilePageCount(work.id), 2);
N.setProfileStorage({ read: async () => { throw new Error('x'); }, remove: persist.removeProfileStorage, write: persist.writeProfileContent });
eq('pages in a profile: unreadable', await A.profilePageCount(work.id), null);
eq('the question names the pages', [A.deleteQuestion('Work', 12), A.deleteQuestion('Work', 1), A.deleteQuestion('Work', null)], [
  '“Work” and all its 12 pages will be deleted from this device. A backup of it is saved first, so you can import it again later.',
  '“Work” and its 1 page will be deleted from this device. A backup of it is saved first, so you can import it again later.',
  '“Work” will be deleted from this device. A backup of it is saved first, so you can import it again later.',
]);
eq('delete: unreadable → nothing deleted', [await A.deleteProfile(work.id), N.hasProfile(work.id)], [{ ok: false, error: '“Work notes” couldn’t be read. Nothing was deleted.' }, true]);
N.setProfileStorage({ read: persist.readProfileTables, remove: persist.removeProfileStorage, write: persist.writeProfileContent });
eq('delete: a profile that is gone', await A.deleteProfile('gone'), { ok: false, error: 'That profile is already gone.' });

const safety: string[] = [];
g.__backupIO.saveSafetyBackup = async () => ({ ok: false, reason: 'cancelled' });
eq('delete: no backup → nothing deleted', [await A.deleteProfile(work.id), N.hasProfile(work.id), Object.keys(idb.dump()).includes(`notit-nb-${work.id}`)], [
  { ok: false, error: 'The backup of “Work notes” couldn’t be saved. Nothing was deleted.' }, true, true,
]);
g.__backupIO.saveSafetyBackup = async () => {
  throw new Error('disk full');
};
eq('delete: a backup that crashes → nothing deleted', [(await A.deleteProfile(work.id)).ok, N.hasProfile(work.id)], [false, true]);
g.__backupIO.saveSafetyBackup = async (bytes: Uint8Array, name: string) => {
  safety.push(name.replace(/\d{4}-\d\d-\d\d-\d{6}/, 'DATE'), titles(readBackupFile(bytes)).join(', '));
  return { ok: true, location: `Backups/${name}` };
};
eq('a backup of a profile, named like Back up now', [(await A.backupProfile('main')).ok, safety.splice(0)], [true, ['notit-My-notes-auto-DATE.zip', 'Getting started, My Space']]);

ls.setItem(`${N.storageNames(work.id).journalPrefix}left`, '[]');
const del = await A.deleteProfile(work.id);
eq('delete a profile not open here: backed up first (like Back up now), then gone with its data', [
  del.ok, safety, N.hasProfile(work.id), saved > 0, Object.keys(idb.dump()).filter((n) => n.includes(work.id)), journalKeys().some((k) => k.includes(work.id)),
], [true, ['notit-Work-notes-auto-DATE.zip', 'Plans, Work notes'], false, true, [], false]);
eq('…this window stays as it is', [left, opened], [0, []]);

// Delete the open one: it stops saving, its data goes; its window closes when another one stays open…
N.setCurrentProfile(travel);
closes = true;
eq('delete the open one, another window open: the window closes', [(await A.deleteProfile(travel)).ok, left, opened, N.hasProfile(travel)], [true, 1, [], false]);
// …else it opens another profile.
N.setCurrentProfile(plain);
closes = false;
eq('delete the open one in the only window: another profile opens there', [(await A.deleteProfile(plain)).ok, left, opened, N.lastUsedProfile()], [true, 2, [['main', undefined]], 'main']);
N.setCurrentProfile('main');

// Never the last one.
await A.deleteProfile(home.id);
eq('only “My notes” is left', N.listProfiles().map((n) => n.name), ['My notes']);
eq('the last profile can’t be deleted', [await A.deleteProfile('main'), N.removeProfile('main')], [{ ok: false, error: 'The last profile can’t be deleted.' }, false]);
N.rememberUsed('main');
const extra = N.addProfile('Extra') as { id: string };
N.rememberUsed(extra.id);
eq('taking the last-used profile off the list points it at the first', [N.removeProfile(extra.id), N.lastUsedProfile(), N.removeProfile('gone')], [true, 'main', false]);

// The synced profile in place of the open one's notes (src/data/sync.ts): stop saving, write, then settings, reload.
{
  const steps: string[] = [];
  opened.length = 0;
  A.setProfileApp({ leave: () => void steps.push('leave'), saveDevice: async () => void steps.push('save device') });
  N.setProfileStorage({ read: persist.readProfileTables, remove: persist.removeProfileStorage, write: async (id) => void steps.push(`write ${id}`) });
  await A.replaceOpenProfile([[{}, '', 0], [{}, '', 0]] as any, () => void steps.push('settings'));
  eq('replace: stop saving, write, settings, save the list, load again at Settings', [steps, opened], [['leave', 'write main', 'settings', 'save device'], [['main', '/settings']]]);
  steps.length = 0;
  opened.length = 0;
  N.setProfileStorage({ read: persist.readProfileTables, remove: persist.removeProfileStorage, write: async () => { throw new Error('full'); } });
  let rejected = false;
  await A.replaceOpenProfile([[{}, '', 0], [{}, '', 0]] as any, () => void steps.push('settings')).catch(() => (rejected = true));
  eq('replace: writing fails → no settings, the window loads what was saved', [rejected, steps, opened], [true, ['leave'], [['main', '/settings']]]);
  N.setProfileStorage({ read: persist.readProfileTables, remove: persist.removeProfileStorage, write: persist.writeProfileContent });
}

p.destroy();
device.destroy();

// ---------- windows (desktop app) ----------

eq('the window wants the profile in its address, then the one it showed', W.wantedByWindow(), ['asked', null]);
W.setWindowProfile('nb1');
eq('…which it remembers for a reload', W.wantedByWindow(), ['asked', 'nb1']);
W.reloadInto('nb2');
W.reloadInto('nb3', '/settings');
eq('loading a profile into the window reloads the page (at its start, or at a path)', [assigned, ss.getItem('notit-window-notebook')], [['/', '/settings'], 'nb3']);
eq('this window’s label; not the app starting (it was opened for a profile)', [W.windowLabel(), W.isAppStart()], ['main', false]);
W.setWindowTitle('Work');
await tick();
eq('the window title is the profile’s name', log.splice(0), ['title Work']);
eq('the desktop app can open windows', W.canOpenWindows, true);
await W.openProfileWindow('abc', 'Work');
eq('a new window for the profile, titled with its name, opening it', log.splice(0), ['new window profile-abc /?profile=abc “Work” overlay']);
await W.openProfileWindow('abc', 'Work');
eq('open again: its window comes to the front', log.splice(0), ['unminimize profile-abc', 'show profile-abc', 'focus profile-abc']);
windows.set('main', Object.assign(Object.create(FakeWebviewWindow.prototype), { label: 'main', unminimize: async () => {}, show: async () => {}, setFocus: async () => void log.push('focus main') }));
await W.openProfileWindow('xyz', 'Home', 'main');
eq('open a profile shown in another window (e.g. the first one): that window comes to the front', log.splice(0), ['focus main']);
await W.openProfileWindow('abc', 'Work', 'closed-long-ago');
eq('…a window that is gone: its own window, or a new one', log.splice(0), ['unminimize profile-abc', 'show profile-abc', 'focus profile-abc']);
let destroyed = 0;
g.window.__TAURI__.window.getCurrentWindow = () => ({ label: 'main', destroy: async () => void destroyed++ });
g.window.__TAURI__.window.getAllWindows = async () => [{ label: 'main' }];
eq('close this window: not the only one', [await W.closeThisWindow(), destroyed], [false, 0]);
g.window.__TAURI__.window.getAllWindows = async () => [{ label: 'main' }, { label: 'profile-abc' }];
eq('close this window: another one stays open', [await W.closeThisWindow(), destroyed], [true, 1]);
const focusHandlers: (() => void)[] = [];
g.window.addEventListener = (ev: string, h: () => void) => ev === 'focus' && focusHandlers.push(h);
g.window.removeEventListener = (_ev: string, h: () => void) => focusHandlers.splice(focusHandlers.indexOf(h), 1);
let focused = 0;
const stopFocus = W.onWindowFocus(() => void focused++);
focusHandlers.forEach((h) => h());
stopFocus();
eq('coming to the front is noticed, until stopped', [focused, focusHandlers.length], [1, 0]);
createFails = true;
let failed = false;
await W.openProfileWindow('def', 'Home').catch(() => (failed = true));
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
