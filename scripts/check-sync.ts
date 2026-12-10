/**
 * The app's sync (src/data/sync.ts, src/data/syncSettings.ts): the server address, the device's sync account and
 * which notebooks sync (device store), the plain words Settings and the switcher show, and – against the real sync
 * server (server/app.mjs, in this process) – turning sync on with a new key or one from another device, a notebook
 * starting to sync, live edits both ways, renames and deletions on either side, "From sync" downloading a notebook,
 * the space used, a full server, deleting everything, and the open notebook's status as it connects, syncs, can't
 * reach the server or is stopped. (The library underneath: scripts/check-sync-e2ee.ts.)
 *
 *   npm run test:sync
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMergeableStore, type MergeableContent } from 'tinybase';
import { OFFICIAL_SYNC_SERVER } from '@/config';
import { seedFirstRun } from '@/data/firstRun';
import { deviceStore, statusStore } from '@/data/local';
import * as M from '@/data/model';
import { ensureRegistry, FIRST_NOTEBOOK_ID, hasNotebook, listNotebooks, nextFreeName, notebookName, NOTEBOOKS, removeNotebook, renameNotebook, setNotebookStorage, uniqueNotebookName } from '@/data/notebooks';
import { store } from '@/data/store';
import * as S from '@/data/sync';
import * as Z from '@/data/syncSettings';
import { connect, normalizeServer } from '@/data/syncClient';
import type { ImageStore } from '@/lib/imageStore';
import { createSyncKey } from '@/lib/syncKey';
// @ts-expect-error – plain JS module of the server
import { configFromEnv, createSyncServer } from '../server/app.mjs';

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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (fn: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await sleep(10);
  }
  return fn();
};
const status = () => [statusStore.getValue('status'), statusStore.getValue('detail')];

// ---------- the server address ----------

const url = (s: string) => {
  const n = normalizeServer(s);
  return 'url' in n ? n.url : `error: ${n.error}`;
};
const OK: [string, string][] = [
  ['notes.example.com', 'https://notes.example.com'],
  ['  https://Notes.Example.com/  ', 'https://notes.example.com'],
  ['wss://notes.example.com', 'https://notes.example.com'],
  ['ws://192.168.1.20:8080', 'http://192.168.1.20:8080'],
  ['http://localhost:3000/', 'http://localhost:3000'],
  ['https://example.com/notes/sync//', 'https://example.com/notes/sync'],
  ['https://[::1]:8443', 'https://[::1]:8443'],
  ['HTTPS://my-server.home.arpa', 'https://my-server.home.arpa'],
];
for (const [input, want] of OK) eq(`server: ${JSON.stringify(input)}`, url(input), want);
const BAD: [string, string][] = [
  ['', 'Enter the address'],
  ['   ', 'Enter the address'],
  ['notes example.com', 'can’t contain spaces'],
  ['ftp://notes.example.com', 'Use an http(s)://'],
  ['javascript://alert(1)', 'Use an http(s)://'],
  ['://notes.example.com', 'doesn’t look like a server address'],
  ['https://notes.example.com/?key=1', '“?” or “#”'],
  ['https://notes.example.com#x', '“?” or “#”'],
  ['https://max:pw@notes.example.com', 'Leave the user name out'],
  ['https://', 'valid host name'],
  ['https://-bad-.com', 'valid host name'],
  ['https://under_score.com', 'valid host name'],
  ['https://notes.example.com:0', 'port must be between'],
  ['https://notes.example.com:70000', 'port must be between'],
  ['https://notes.example.com/a b', 'can’t contain spaces'],
  ['https://notes.example.com/<x>', 'path in the address'],
];
for (const [input, want] of BAD) {
  const got = url(input);
  eq(`server refused: ${JSON.stringify(input)}`, got.startsWith('error: ') && got.includes(want), true);
}

// ---------- the server choice, the words on screen ----------

eq('choice: the official server', Z.chosenServer('official', 'ignored'), { url: OFFICIAL_SYNC_SERVER });
eq('choice: my own server, as typed', Z.chosenServer('own', ' Notes.Example.com/ '), { url: 'https://notes.example.com' });
eq('choice: my own server, nothing typed', Z.chosenServer('own', ''), { error: 'Enter the address of your notes server.' });
eq('server label: official / own', [Z.serverLabel(OFFICIAL_SYNC_SERVER), Z.serverLabel('https://notes.example.com')], ['Official Notit server', 'notes.example.com']);
eq('official server?', [Z.isOfficialServer(OFFICIAL_SYNC_SERVER), Z.isOfficialServer('https://notes.example.com')], [true, false]);
const MB = 1024 * 1024;
eq(
  'sizes in plain units',
  [0, 2048, 300 * 1024, 312 * MB, 1024 * MB, 1536 * MB, 9.5 * MB].map(Z.formatBytes),
  ['0 MB', '2 KB', '0.3 MB', '312 MB', '1 GB', '1.5 GB', '9.5 MB'],
);
eq('usage line', Z.formatUsage(312 * MB, 1024 * MB), '312 MB of 1 GB used');
eq('typed confirmation', ['delete', ' DELETE ', 'delet', 'yes'].map(Z.deleteWordTyped), [true, true, false, false]);
eq(
  'open notebook: status → state',
  [['connecting'], ['syncing'], ['synced'], ['offline'], ['refused'], ['error'], ['error', 'full'], ['error', 'too-big'], ['off']].map(([s, k]) => Z.openNotebookState(s, k)),
  ['syncing', 'syncing', 'synced', 'offline', 'error', 'error', 'full', 'full', 'local'],
);
eq('every state has words', Object.keys(Z.SYNC_STATE_LABEL).length, 8);

// ---------- the device's account and its notebooks (device store) ----------

const resetDevice = () => {
  deviceStore.setMergeableContent(createMergeableStore().getMergeableContent());
  ensureRegistry(1);
};
resetDevice();
eq('sync off at first', [Z.deviceSync(), Z.notebookSyncId(FIRST_NOTEBOOK_ID), Z.notebookState(FIRST_NOTEBOOK_ID, FIRST_NOTEBOOK_ID, 'off')], [null, '', 'off']);
Z.saveDeviceSync('https://notes.example.com', 'words');
eq('saved account', Z.deviceSync(), { server: 'https://notes.example.com', key: 'words' });
eq('a notebook is local until it is turned on', [Z.isNotebookSynced(FIRST_NOTEBOOK_ID), Z.notebookState(FIRST_NOTEBOOK_ID, FIRST_NOTEBOOK_ID, 'off')], [false, 'local']);
const mainServerId = Z.serverIdFor(FIRST_NOTEBOOK_ID);
eq('“main” gets a new server id (32 hex)', /^[0-9a-f]{32}$/.test(mainServerId), true);
const hexId = 'ab'.repeat(16);
eq('a 32-hex local id gets a new server id too', [Z.serverIdFor(hexId) !== hexId, /^[0-9a-f]{32}$/.test(Z.serverIdFor(hexId))], [true, true]);
Z.markSynced(FIRST_NOTEBOOK_ID, mainServerId, 'My notes');
eq('marked synced', [Z.notebookSyncId(FIRST_NOTEBOOK_ID), Z.serverIdFor(FIRST_NOTEBOOK_ID)], [mainServerId, mainServerId]);
eq('states: open here (live) / elsewhere (waiting)', [Z.notebookState(FIRST_NOTEBOOK_ID, FIRST_NOTEBOOK_ID, 'synced'), Z.notebookState(FIRST_NOTEBOOK_ID, 'other', 'synced')], ['synced', 'waiting']);
Z.markSynced('nope', 'x', 'x');
eq('a notebook that isn’t here can’t be marked', deviceStore.hasRow(NOTEBOOKS, 'nope'), false);
Z.markLocalOnly(FIRST_NOTEBOOK_ID);
eq(
  'local only again: its server id is forgotten, the next start gets a new one',
  [Z.isNotebookSynced(FIRST_NOTEBOOK_ID), deviceStore.getCell(NOTEBOOKS, FIRST_NOTEBOOK_ID, 'syncId'), Z.serverIdFor(FIRST_NOTEBOOK_ID) !== mainServerId],
  [false, undefined, true],
);
Z.markLocalOnly('nope');
eq('a notebook that isn’t here can’t be marked local', deviceStore.hasRow(NOTEBOOKS, 'nope'), false);
Z.markSynced(FIRST_NOTEBOOK_ID, mainServerId, 'My notes');

const remoteWork = { id: 'cd'.repeat(16), name: 'Work' };
const remoteMine = { id: mainServerId, name: 'My notes' };
eq(
  'not on this device: by name, without ours or unreadable ones',
  Z.notOnDevice([remoteWork, remoteMine, { id: 'ef'.repeat(16), name: null }, { id: '01'.repeat(16), name: 'Archive' }]),
  [{ id: '01'.repeat(16), name: 'Archive' }, remoteWork],
);
renameNotebook(FIRST_NOTEBOOK_ID, 'Work');
const local = Z.addFromSync(remoteWork, remoteWork.id, 5);
eq('from sync: same id, a name a local notebook has gets a number here, synced', [local, notebookName(local), Z.notebookSyncId(local)], [remoteWork.id, 'Work 2', remoteWork.id]);
eq('from sync: no longer offered', Z.notOnDevice([remoteWork]), []);
eq('unique names: long ones are cut to fit their number', [uniqueNotebookName('n'.repeat(70)).length, uniqueNotebookName('  Work  '), uniqueNotebookName('wORK'), uniqueNotebookName(''), uniqueNotebookName('Work', FIRST_NOTEBOOK_ID)], [60, 'Work 3', 'wORK 3', 'Notebook', 'Work']);
renameNotebook(FIRST_NOTEBOOK_ID, 'w'.repeat(60));
eq('unique names: a taken long name', [uniqueNotebookName('w'.repeat(60)).length, uniqueNotebookName('w'.repeat(60)).endsWith('w 2')], [60, true]);
Z.markLocalOnly(FIRST_NOTEBOOK_ID);
renameNotebook(FIRST_NOTEBOOK_ID, 'Work');
eq('reconcile: kept as “Work 2” while a local notebook is called “Work”', [Z.reconcileRemote([remoteWork]), notebookName(local)], [{ renamed: [], gone: [] }, 'Work 2']);
renameNotebook(FIRST_NOTEBOOK_ID, 'Home');
eq('reconcile: back to the server’s name once it is free here', [Z.reconcileRemote([remoteWork]), notebookName(local)], [{ renamed: [local], gone: [] }, 'Work']);
renameNotebook(local, 'Work 2');
renameNotebook(FIRST_NOTEBOOK_ID, 'Work');
Z.markSynced(FIRST_NOTEBOOK_ID, mainServerId, 'My notes');

// ---------- names in the sync account ----------

const acct = (...names: (string | null)[]) => names.map((name, i) => ({ id: `n${i}`, name }));
eq('free name: the name itself when nobody has it', nextFreeName('  My   notes ', () => false), 'My notes');
eq('free name: “Name 2”, “Name 3”…, with a space, no brackets', nextFreeName('My notes', (n) => ['my notes', 'my notes 2'].includes(n.toLowerCase())), 'My notes 3');
eq('account: taken, tidied and in any case', [Z.accountNameTaken(acct('My notes'), ' my  NOTES '), Z.accountNameTaken(acct('My notes'), 'Work'), Z.accountNameTaken(acct('My notes'), 'my notes', 'n0'), Z.accountNameTaken(acct(null), 'x')], ['My notes', null, null, null]);
eq('dedupe: unique names – nothing to do', Z.dedupeAccountNames(acct('My notes', 'Work', null, 'My notes 2')), []);
eq('dedupe: the first keeps its name, later ones get the next free one', Z.dedupeAccountNames(acct('My notes', 'my notes ', 'Work', 'My notes')), [{ id: 'n1', name: 'my notes 2' }, { id: 'n3', name: 'My notes 3' }]);
eq('dedupe: a free name no notebook in the list has, also a later one', Z.dedupeAccountNames(acct('My notes', 'My notes', 'My notes 2')), [{ id: 'n1', name: 'My notes 3' }]);
eq('dedupe: unreadable names are left alone', Z.dedupeAccountNames(acct(null, null, 'A', 'a')), [{ id: 'n3', name: 'a 2' }]);
{
  // Idempotent: once the renames are in, there is nothing left – and any device with the same list does the same.
  const list = acct('My notes', 'My notes', 'My notes', 'My notes 2');
  const fix = Z.dedupeAccountNames(list);
  const fixed = list.map((r) => ({ ...r, name: fix.find((f) => f.id === r.id)?.name ?? r.name }));
  eq('dedupe: the same renames on every device', [fix, Z.dedupeAccountNames(list.map((r) => ({ ...r })))], [[{ id: 'n1', name: 'My notes 3' }, { id: 'n2', name: 'My notes 4' }], fix]);
  eq('dedupe: done once – nothing left to rename', Z.dedupeAccountNames(fixed), []);
}
eq('turn on: own name when the account doesn’t have it', Z.accountFreeName(FIRST_NOTEBOOK_ID, acct('My notes')), 'Work');
eq('turn on: next free name when it does (free here too)', Z.accountFreeName(FIRST_NOTEBOOK_ID, acct('work', 'My notes')), 'Work 3');
let threw = '';
try {
  Z.addFromSync(remoteWork, remoteWork.id);
} catch (e) {
  threw = String((e as Error).message);
}
eq('from sync twice with one id: refused', threw, 'That notebook is already on this device.');

// Another device renamed "Work" and deleted "My notes" from the server.
const r1 = Z.reconcileRemote([{ id: remoteWork.id, name: 'Job' }]);
eq('reconcile: renamed elsewhere → new name; deleted → local only', [r1, notebookName(local), Z.isNotebookSynced(FIRST_NOTEBOOK_ID)], [{ renamed: [local], gone: [FIRST_NOTEBOOK_ID] }, 'Job', false]);
renameNotebook(local, 'Job here');
eq('reconcile: a synced notebook has the server’s name here (no name of its own)', [Z.reconcileRemote([{ id: remoteWork.id, name: 'Job' }]), notebookName(local)], [{ renamed: [local], gone: [] }, 'Job']);
renameNotebook(local, 'Job here');
eq('reconcile: unreadable name changes nothing', [Z.reconcileRemote([{ id: remoteWork.id, name: null }]), notebookName(local)], [{ renamed: [], gone: [] }, 'Job here']);

// Renamed here while the server can't be reached: pending until sent; the newer name here wins over the server's.
eq('pending rename: none yet', Z.pendingRenames(), []);
Z.markRenamePending(local);
Z.markRenamePending(FIRST_NOTEBOOK_ID); // doesn't sync (any more): nothing to send
eq('pending rename: only the synced one', Z.pendingRenames(), [local]);
eq('pending rename: the server’s name doesn’t win', [Z.reconcileRemote([{ id: remoteWork.id, name: 'Job elsewhere' }]), notebookName(local)], [{ renamed: [], gone: [] }, 'Job here']);
Z.renameSent(local, 'Job');
eq('pending rename: an older name sent – still pending', Z.pendingRenames(), [local]);
Z.renameSent(local, 'Job here');
eq('pending rename: sent', [Z.pendingRenames(), deviceStore.getCell(NOTEBOOKS, local, 'syncName')], [[], 'Job here']);
eq('pending rename: then a rename elsewhere wins again', [Z.reconcileRemote([{ id: remoteWork.id, name: 'Job elsewhere' }]).renamed, notebookName(local)], [[local], 'Job elsewhere']);
Z.markRenamePending(local);

Z.clearDeviceSync();
eq(
  'sync off: account and every notebook’s sync forgotten, notebooks stay',
  [Z.deviceSync(), Z.isNotebookSynced(local), deviceStore.getCell(NOTEBOOKS, local, 'syncId'), deviceStore.getCell(NOTEBOOKS, local, 'syncRename'), hasNotebook(local)],
  [null, false, undefined, undefined, true],
);

// ---------- against the real server ----------

const reset = () => {
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  resetDevice();
};
const tmp = mkdtempSync(join(tmpdir(), 'notit-sync-check-'));
const quiet = { log: { warn() {}, error() {} } };
const server = createSyncServer(configFromEnv({ DATA_DIR: tmp, WEB_DIR: tmp, NEW_ACCOUNTS_PER_DAY: '100' }), quiet);
const base = `http://127.0.0.1:${await server.listen(0)}`;
const written = new Map<string, MergeableContent>();
setNotebookStorage({ read: async () => null, remove: async () => {}, write: async (id, c) => void written.set(id, c) });
const stops: (() => void)[] = [];
try {
  reset();
  eq('turn on: words that aren’t a key', await S.turnOnSync(base, 'an old access key', true), 'A sync key has 24 words – this has 4.');
  eq('turn on: unreachable server', await S.turnOnSync('http://127.0.0.1:9', createSyncKey(), true), 'Can’t reach 127.0.0.1:9 – retrying in the background.');
  eq('turn on: a key this server doesn’t know', await S.turnOnSync(base, createSyncKey(), false), 'This sync key isn’t known on this server. Check the words – or the server, if you use your own.');
  eq('nothing saved after failures', Z.deviceSync(), null);

  // Another device made the account and wrote notes, including a sub-page whose owner block didn't make it.
  const key = createSyncKey();
  const other = await connect(base, key, { create: true });
  const nb = await other.createRemoteNotebook('Notes');
  const os = createMergeableStore('other');
  os.setRow('spaces', 'acct', { rootPageId: 'acct-root', order: 1, color: '', createdAt: 1 });
  os.setRow('pages', 'acct-root', { spaceId: 'acct', parentBlockId: '', title: 'Account', createdAt: 1, updatedAt: 1 });
  os.setRow('blocks', 'acct-b', { pageId: 'acct-root', type: 'text', text: 'synced note', indent: 0, order: 1, createdAt: 1, updatedAt: 1 });
  const orphan = 'orphanpage00000000';
  os.setRow('pages', orphan, { spaceId: 'acct', parentBlockId: 'acct-b', title: 'Lost?', createdAt: 1, updatedAt: 1 });
  os.setRow('blocks', 'orphan-b', { pageId: orphan, type: 'text', text: 'keep me', indent: 0, order: 1, createdAt: 1, updatedAt: 1 });
  const otherImages = new Map<string, Blob>();
  const otherSync = other.syncNotebook(nb.id, os, {
    debounceMs: 10,
    images: { local: { has: async (n) => otherImages.has(n), read: async (n) => otherImages.get(n) ?? null, write: async (n, b) => void otherImages.set(n, new Blob([b])), onAdded: () => () => {} }, minRetryMs: 20, maxRetryMs: 100, debounceMs: 10 },
  });
  await sleep(200);

  // This device: fresh, with its welcome space and an image store; the key as typed (any case, line breaks).
  reset();
  const seed = seedFirstRun()!;
  const stopSync = S.startSync({ debounceMs: 10 });
  stops.push(stopSync);
  eq('sync off: status off', status()[0], 'off');
  eq('turn on with the key from the other device', await S.turnOnSync(`${base}/`, key.toUpperCase().replace(/ /g, '\n'), false), null);
  eq('saved: tidy server and words', Z.deviceSync(), { server: base, key });
  eq('“My notes” doesn’t sync by itself', [Z.isNotebookSynced(FIRST_NOTEBOOK_ID), status()[0]], [false, 'off']);

  // From sync: the account's "Notes" isn't here.
  const offered = await S.notebooksToDownload();
  eq('from sync: lists the account’s notebook', offered, [{ id: nb.id, name: 'Notes' }]);
  const progress: number[] = [];
  const got = await S.downloadNotebook({ id: nb.id, name: 'Notes' }, (p) => progress.push(p));
  eq('download: the notebook with the same id, synced', [got, notebookName(nb.id), Z.notebookSyncId(nb.id)], [{ id: nb.id }, 'Notes', nb.id]);
  eq('download: progress up to 100 %', [progress.length > 0, progress.at(-1)], [true, 1]);
  const content = written.get(nb.id);
  const downloaded = createMergeableStore();
  if (content) downloaded.setMergeableContent(content);
  eq('download: its notes written to its storage', downloaded.getCell('blocks', 'acct-b', 'text'), 'synced note');
  eq('download: nothing left to offer', await S.notebooksToDownload(), []);
  eq('download: a notebook that isn’t there', 'error' in (await S.downloadNotebook({ id: 'ee'.repeat(16), name: 'X' })), true);

  // Open "Notes" here (what switching does): the window syncs it.
  stopSync();
  stops.pop();
  const { setCurrentNotebook } = await import('@/data/notebooks');
  setCurrentNotebook(nb.id);
  const pic = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
  const picName = `${createHash('sha256').update(pic).digest('hex')}.png`;
  const mine = new Map<string, Blob>([[picName, new Blob([pic])]]);
  const images: ImageStore = { has: async (n) => mine.has(n), read: async (n) => mine.get(n) ?? null, write: async (n, b) => void mine.set(n, new Blob([b])), onAdded: () => () => {} };
  g.__setImageStore(images);
  // A fresh notebook here still holding only its untouched first space (like a new device's welcome space).
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  const seed2 = seedFirstRun(nb.id, 'Notes')!;
  const seen: string[] = [];
  const unwatch = statusStore.addValueListener('status', (_s, _id, v) => seen.push(String(v)));
  stops.push(S.startSync({ debounceMs: 10 }));
  eq('open synced notebook: synced', await until(() => status()[0] === 'synced' && M.liveSpaceIds().includes('acct')), true);
  statusStore.delListener(unwatch);
  eq('connecting → syncing → synced', seen.slice(0, 3), ['connecting', 'syncing', 'synced']);
  eq('the untouched first space is in the Trash', [M.liveSpaceIds(), !!store.getCell('spaces', seed2, 'trashedAt')], [['acct'], true]);
  eq('the orphaned sub-page is re-homed with its content', [M.isPageAlive(orphan), M.liveBlockIds(orphan).map((id) => M.getBlock(id)?.text)], [true, ['keep me']]);
  eq('nothing left to repair', M.treeNeedsRepair(), false);
  void seed;

  // Live both ways.
  os.setCell('blocks', 'acct-b', 'text', 'edited elsewhere');
  eq('live: another device’s edit arrives', await until(() => store.getCell('blocks', 'acct-b', 'text') === 'edited elsewhere', 3000), true);
  store.setCell('blocks', 'acct-b', 'text', 'edited here');
  eq('live: this device’s edit reaches the other', await until(() => os.getCell('blocks', 'acct-b', 'text') === 'edited here', 3000), true);
  store.setRow('blocks', 'img', { pageId: 'acct-root', type: 'image', image: `img:${picName}`, order: 2, createdAt: 2, updatedAt: 2 });
  eq('images: this device’s picture reaches the other device', await until(() => otherImages.has(picName)), true);

  // Space used.
  const u = await S.syncUsage();
  eq('usage: bytes used of 1 GB', ['used' in u && u.used > 0, 'quota' in u && u.quota], [true, 1024 * MB]);

  // Renames: here → everywhere; elsewhere → here.
  renameNotebook(nb.id, 'Notes 2026');
  eq('rename here: on the server too', await S.renameOnServer(nb.id), null);
  eq('the server has the new name', (await other.listNotebooks()).map((n) => n.name), ['Notes 2026']);
  await other.renameRemoteNotebook(nb.id, 'Journal');
  eq('renamed on another device: this device takes the name', await until(() => notebookName(nb.id) === 'Journal'), true);
  eq('rename of a notebook that doesn’t sync: nothing to do', await S.renameOnServer(FIRST_NOTEBOOK_ID), null);

  // The trash deletes only this device's copy (src/data/notebookActions.ts deleteNotebook takes it off the list
  // before its data goes): the sync stops at once and nothing here makes it again; the server keeps it, the other
  // device keeps syncing it, and it is offered to download – with what was written meanwhile.
  removeNotebook(nb.id);
  eq('deleted here: its sync stops at once', [status()[0], Z.isNotebookSynced(nb.id)], ['off', false]);
  os.setCell('blocks', 'acct-b', 'text', 'written while it was away');
  await sleep(300);
  eq('deleted here: nothing more arrives here, it isn’t made again', [store.getCell('blocks', 'acct-b', 'text'), hasNotebook(nb.id)], ['edited here', false]);
  eq('deleted here: still on the server', (await other.listNotebooks()).map((n) => n.id), [nb.id]);
  eq('deleted here: offered to download', await S.notebooksToDownload(), [{ id: nb.id, name: 'Journal' }]);
  eq('download it again', await S.downloadNotebook({ id: nb.id, name: 'Journal' }), { id: nb.id });
  const back = createMergeableStore();
  back.setMergeableContent(written.get(nb.id)!);
  eq('back with what the other device wrote meanwhile', [back.getCell('blocks', 'acct-b', 'text'), Z.notebookSyncId(nb.id)], ['written while it was away', nb.id]);
  eq('syncs again when open', await until(() => status()[0] === 'synced' && store.getCell('blocks', 'acct-b', 'text') === 'written while it was away'), true);

  // The sync switch for "My notes": made on the server, by its name.
  eq('sync “My notes”', await S.setNotebookSync(FIRST_NOTEBOOK_ID, true), null);
  const mainId = Z.notebookSyncId(FIRST_NOTEBOOK_ID);
  eq('on the server, by its name', (await other.listNotebooks()).map((n) => [n.id, n.name]).find((n) => n[0] === mainId)?.[1], 'My notes');
  eq('sync a notebook that isn’t here', await S.setNotebookSync('gone', true), 'That notebook is gone.');

  // Off for the open notebook: removed from the server (a notebook syncs on all devices or none), kept here.
  eq('stop syncing the open notebook', await S.setNotebookSync(nb.id, false), null);
  eq('status off', await until(() => status()[0] === 'off'), true);
  eq('removed from the server', (await other.listNotebooks()).some((n) => n.id === nb.id), false);
  eq(
    'kept here, only on this device, its server id forgotten',
    [store.getCell('blocks', 'acct-b', 'text'), Z.isNotebookSynced(nb.id), deviceStore.getCell(NOTEBOOKS, nb.id, 'syncId')],
    ['written while it was away', false, undefined],
  );
  eq('off again: nothing to do', await S.setNotebookSync(nb.id, false), null);
  eq('on again', await S.setNotebookSync(nb.id, true), null);
  const again = Z.notebookSyncId(nb.id);
  eq('on again: a new server notebook, by its name', [again !== nb.id, (await other.listNotebooks()).find((n) => n.id === again)?.name], [true, notebookName(nb.id)]);
  eq('on again: syncs', await until(() => status()[0] === 'synced'), true);

  // Off when another device removed it from the server already: done all the same.
  Z.markSynced(FIRST_NOTEBOOK_ID, 'ee'.repeat(16), 'My notes');
  eq('off for a notebook the server no longer has', [await S.setNotebookSync(FIRST_NOTEBOOK_ID, false), Z.isNotebookSynced(FIRST_NOTEBOOK_ID)], [null, false]);
  eq('sync “My notes” again', await S.setNotebookSync(FIRST_NOTEBOOK_ID, true), null);
  const mainId2 = Z.notebookSyncId(FIRST_NOTEBOOK_ID);

  // Deleted from the server by another device: this device keeps it, local only.
  await other.deleteRemoteNotebook(mainId2);
  eq('deleted elsewhere: local only here, notes kept', await until(() => !Z.isNotebookSynced(FIRST_NOTEBOOK_ID)), true);
  eq('sync “My notes” (still there)', await S.setNotebookSync(FIRST_NOTEBOOK_ID, true), null);
  await other.deleteRemoteNotebook(mainId);
  await other.deleteRemoteNotebook(Z.notebookSyncId(FIRST_NOTEBOOK_ID));
  otherSync.stop();

  // Delete on the server from here.
  eq('delete “Journal” on the server', await S.deleteOnServer(again), null);
  eq('gone from the server', (await other.listNotebooks()).length, 0);
  eq('the open notebook stops syncing, kept here', await until(() => !Z.isNotebookSynced(nb.id) && status()[0] === 'off'), true);

  // Delete everything: the account goes, sync is off here.
  eq('delete everything', await S.deleteEverything(), null);
  eq('sync off afterwards', Z.deviceSync(), null);
  let unknown = '';
  try {
    await connect(base, key);
  } catch (e) {
    unknown = String((e as { kind?: string }).kind);
  }
  eq('the key no longer works there', unknown, 'unknown-key');
  eq('usage with sync off', await S.syncUsage(), { error: 'Sync is off on this device. Turn it on in Settings → Sync account.' });
  other.close();
  g.__setImageStore(null);

  // Turn off: notebooks stay, nothing syncs.
  eq('new key on this server', await S.turnOnSync(base, createSyncKey(), true), null);
  eq('sync this notebook', await S.setNotebookSync(nb.id, true), null);
  eq('synced', await until(() => status()[0] === 'synced'), true);
  S.turnOffSync();
  eq('turned off: status off, notebook kept, local only', [await until(() => status()[0] === 'off'), hasNotebook(nb.id), Z.isNotebookSynced(nb.id)], [true, true, false]);

  // Unreachable: offline, in plain words.
  Z.saveDeviceSync('http://127.0.0.1:9', createSyncKey());
  Z.markSynced(nb.id, nb.id, 'x');
  eq('unreachable: offline', await until(() => status()[0] === 'offline'), true);
  eq('unreachable: the detail', status()[1], 'Can’t reach 127.0.0.1:9 – retrying in the background.');
  Z.clearDeviceSync();
  eq('off again', await until(() => status()[0] === 'off'), true);

  // A full server: the plain message, and the state "full".
  const tiny = createSyncServer(configFromEnv({ DATA_DIR: join(tmp, 'tiny'), WEB_DIR: tmp, QUOTA_MB: '0.002' }), quiet);
  const tinyUrl = `http://127.0.0.1:${await tiny.listen(0)}`;
  store.setRow('blocks', 'big', { pageId: 'acct-root', type: 'text', text: Array.from({ length: 6000 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join(''), order: 3, createdAt: 3, updatedAt: 3 });
  eq('tiny server: on', await S.turnOnSync(tinyUrl, createSyncKey(), true), null);
  eq('tiny server: notebook made', await S.setNotebookSync(nb.id, true), null);
  eq('full: error with kind full', await until(() => statusStore.getValue('kind') === 'full'), true);
  eq('full: the state and the plain message', [Z.notebookState(nb.id, nb.id, String(status()[0]), 'full'), status()[1]], ['full', 'Your 2 KB on this sync server is full. Delete notebooks or images you no longer need.']);
  S.turnOffSync();
  await tiny.close();

  // A server that takes no new sync keys: said so in plain words.
  const closed = createSyncServer({ ...configFromEnv({ DATA_DIR: join(tmp, 'closed'), WEB_DIR: tmp }), newAccountsPerDay: 0 }, quiet);
  const closedUrl = `http://127.0.0.1:${await closed.listen(0)}`;
  eq('closed server: plain words', await S.turnOnSync(closedUrl, createSyncKey(), true), 'This sync server doesn’t take new sync keys.');
  await closed.close();

  // Renamed while the server can't be reached: kept here, no error; sent once connected again – but a notebook
  // deleted from the server meanwhile isn't made again by it.
  let unreachable = false;
  S.setSyncFetch((async (...a: Parameters<typeof fetch>) => {
    if (unreachable) throw new TypeError('Failed to fetch');
    return fetch(...a);
  }) as typeof fetch);
  eq('offline rename: sync on', await S.turnOnSync(base, createSyncKey(), true), null);
  eq('offline rename: sync “My notes”', await S.setNotebookSync(FIRST_NOTEBOOK_ID, true), null);
  const offId = Z.notebookSyncId(FIRST_NOTEBOOK_ID);
  const firstName = notebookName(FIRST_NOTEBOOK_ID);
  unreachable = true;
  renameNotebook(FIRST_NOTEBOOK_ID, 'Renamed offline');
  eq(
    'offline rename: no error, kept here, pending',
    [await S.renameOnServer(FIRST_NOTEBOOK_ID), notebookName(FIRST_NOTEBOOK_ID), Z.pendingRenames()],
    [null, 'Renamed offline', [FIRST_NOTEBOOK_ID]],
  );
  unreachable = false;
  eq('offline rename: connected again', await S.notebooksToDownload(), []);
  const viaKey = await connect(base, String(deviceStore.getValue('syncKey')));
  eq('offline rename: sent, the server has it', [Z.pendingRenames(), (await viaKey.listNotebooks()).find((n) => n.id === offId)?.name], [[], 'Renamed offline']);
  unreachable = true;
  renameNotebook(FIRST_NOTEBOOK_ID, 'Renamed again');
  eq('offline rename again: pending', [await S.renameOnServer(FIRST_NOTEBOOK_ID), Z.pendingRenames()], [null, [FIRST_NOTEBOOK_ID]]);
  await viaKey.deleteRemoteNotebook(offId);
  unreachable = false;
  await S.notebooksToDownload();
  eq('deleted meanwhile: not made again, local only', [(await viaKey.listNotebooks()).length, Z.isNotebookSynced(FIRST_NOTEBOOK_ID), Z.pendingRenames()], [0, false, []]);
  viaKey.close();
  S.turnOffSync();
  S.setSyncFetch(undefined);
  renameNotebook(FIRST_NOTEBOOK_ID, firstName);

  // Names are unique within the sync account.
  {
    let puts = 0;
    S.setSyncFetch((async (...a: Parameters<typeof fetch>) => {
      if (a[1]?.method === 'PUT' && /\/notebooks\/[0-9a-f]{32}$/.test(String(a[0]))) puts++;
      return fetch(...a);
    }) as typeof fetch);
    eq('names: sync on', await S.turnOnSync(base, createSyncKey(), true), null);
    const elsewhere = await connect(base, String(deviceStore.getValue('syncKey')));
    const names = async () => (await elsewhere.listNotebooks()).map((n) => n.name);
    const mine = notebookName(FIRST_NOTEBOOK_ID);
    await elsewhere.createRemoteNotebook(mine.toUpperCase()); // another device's notebook, same name
    eq(
      'turn on with a name the account has: the next free name, here and on the server',
      [await S.setNotebookSync(FIRST_NOTEBOOK_ID, true), notebookName(FIRST_NOTEBOOK_ID), await names()],
      [null, `${mine} 2`, [mine.toUpperCase(), `${mine} 2`]],
    );
    eq(
      'rename to a name the account has: refused, nothing changed',
      [await S.renameEverywhere(FIRST_NOTEBOOK_ID, ` ${mine.toLowerCase()} `), notebookName(FIRST_NOTEBOOK_ID), Z.pendingRenames()],
      [`There’s already a notebook called “${mine.toUpperCase()}”.`, `${mine} 2`, []],
    );
    eq('rename to a name this device has: refused', await S.renameEverywhere(FIRST_NOTEBOOK_ID, notebookName(nb.id)), `There’s already a notebook called “${notebookName(nb.id)}”.`);
    eq('rename to its own name in another case: fine', await S.renameEverywhere(FIRST_NOTEBOOK_ID, `${mine} 2`.toUpperCase()), null);
    eq('rename to a free name: here and on the server', [await S.renameEverywhere(FIRST_NOTEBOOK_ID, 'Fresh'), await until(() => !Z.pendingRenames().length)], [null, true]);
    eq('the server has it', await names(), [mine.toUpperCase(), 'Fresh']);

    // Duplicates already in the account (two devices turned sync on at once): renamed once, the same way, for good.
    await elsewhere.createRemoteNotebook('Dup');
    await elsewhere.createRemoteNotebook('fresh');
    await elsewhere.createRemoteNotebook('dup');
    const seen = await elsewhere.listNotebooks();
    puts = 0;
    await S.notebooksToDownload();
    eq('duplicates: the later ones renamed on the server', await names(), [mine.toUpperCase(), 'Fresh', 'Dup', 'fresh 2', 'dup 2']);
    eq('duplicates: one rename each', puts, 2);
    eq('duplicates: this device’s notebook kept its name (it came first)', notebookName(FIRST_NOTEBOOK_ID), 'Fresh');
    eq('duplicates: another device works out the same renames from the same list', Z.dedupeAccountNames(seen).map((r) => r.name), ['fresh 2', 'dup 2']);
    puts = 0;
    await S.notebooksToDownload();
    await S.notebooksToDownload();
    eq('duplicates: fixed once – nothing sent again', puts, 0);

    // Renamed by another device to clash with this device's notebook, made later: this one keeps its name.
    const later = (await elsewhere.listNotebooks()).at(-1)!;
    await elsewhere.renameRemoteNotebook(later.id, 'FRESH');
    await S.notebooksToDownload();
    eq('a later clash: the later one is renamed', [await names(), notebookName(FIRST_NOTEBOOK_ID)], [[mine.toUpperCase(), 'Fresh', 'Dup', 'fresh 2', 'FRESH 3'], 'Fresh']);
    // Ours made later than a clash: ours is the one renamed, here too.
    await elsewhere.renameRemoteNotebook(seen[0].id, 'Fresh');
    await S.notebooksToDownload();
    eq('ours is the later one: renamed here too', [(await names())[0], (await names())[1], notebookName(FIRST_NOTEBOOK_ID)], ['Fresh', 'Fresh 4', 'Fresh 4']);
    elsewhere.close();
    S.turnOffSync();
    S.setSyncFetch(undefined);
    renameNotebook(FIRST_NOTEBOOK_ID, firstName);
  }

  // Checks can count the requests.
  let calls = 0;
  S.setSyncFetch((async (...a: Parameters<typeof fetch>) => {
    calls++;
    return fetch(...a);
  }) as typeof fetch);
  await S.turnOnSync(base, createSyncKey(), true);
  eq('another fetch is used', calls > 0, true);
  S.turnOffSync();
  S.setSyncFetch(undefined);
  eq('list of notebooks intact', listNotebooks().length, 2);
} catch (err) {
  fails++;
  console.log('✗ no exception', err);
} finally {
  stops.forEach((s) => s());
  await server.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
