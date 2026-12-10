/**
 * The app's sync (src/data/sync.ts, src/data/syncSettings.ts): the server address, each profile's own sync settings
 * (one sync key = one profile, in the device store), the plain words Settings shows, and – against the real sync
 * server (server/app.mjs, in this process) – Create sync key (this profile goes up), "I have a sync key" (the synced
 * profile replaces this one's pages: silently when untouched, else after the question and a backup; Cancel changes
 * nothing; an empty account gets this profile; of two, the first is taken), another profile staying off and silent,
 * live edits and images both ways, the space used, a profile deleted from the server, a full server, deleting
 * everything, and the open profile's status as it connects, syncs, can't reach the server or is stopped. (The library
 * underneath: scripts/check-sync-e2ee.ts.)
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
import { deviceStore, localStore, statusStore } from '@/data/local';
import * as M from '@/data/model';
import { setProfileApp } from '@/data/profileActions';
import { addProfile, ensureRegistry, FIRST_PROFILE_ID, hasProfile, listProfiles, PROFILES, setCurrentProfile, setProfileStorage } from '@/data/profiles';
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
  'the open profile: status → state',
  [['connecting'], ['syncing'], ['synced'], ['offline'], ['refused'], ['error'], ['error', 'full'], ['error', 'too-big'], ['off']].map(([s, k]) => Z.syncState(true, s, k)),
  ['syncing', 'syncing', 'synced', 'offline', 'error', 'error', 'full', 'full', 'syncing'],
);
eq('a profile without a key: off, whatever the status', [Z.syncState(false, 'synced'), Z.syncState(false, 'error', 'full')], ['off', 'off']);
eq('every state has words', Object.keys(Z.SYNC_STATE_LABEL).length, 6);

// ---------- sync settings per profile (device store) ----------

const resetDevice = () => {
  deviceStore.setMergeableContent(createMergeableStore().getMergeableContent());
  ensureRegistry(1);
};
resetDevice();
const work = (addProfile('Work') as { id: string }).id;
const settingsA = { server: 'https://a.example.com', key: 'words a', syncId: 'aa'.repeat(16) };
const settingsB = { server: 'https://b.example.com', key: 'words b', syncId: 'bb'.repeat(16) };
eq('sync off at first, for every profile', [Z.profileSync(), Z.profileSync(FIRST_PROFILE_ID), Z.profileSync(work)], [null, null, null]);
Z.saveProfileSync(FIRST_PROFILE_ID, settingsA);
eq('saved for “My notes” only; the open profile is the default', [Z.profileSync(FIRST_PROFILE_ID), Z.profileSync(), Z.profileSync(work)], [settingsA, settingsA, null]);
Z.saveProfileSync(work, settingsB);
eq('each profile has its own key and server', [Z.profileSync(FIRST_PROFILE_ID), Z.profileSync(work)], [settingsA, settingsB]);
Z.saveProfileSync('gone', settingsB);
eq('a profile that isn’t here gets nothing', [Z.profileSync('gone'), hasProfile('gone')], [null, false]);
eq('one key = one profile: who else has this key', [Z.profileWithKey(settingsB.server, settingsB.key), Z.profileWithKey(settingsB.server, settingsB.key, work), Z.profileWithKey(settingsA.server, settingsB.key), Z.profileWithKey(settingsA.server, settingsA.key)], ['Work', null, null, null]);
deviceStore.delCell(PROFILES, work, 'syncId');
eq('without its server id it doesn’t sync', Z.profileSync(work), null);
deviceStore.setPartialRow(PROFILES, work, { syncId: settingsB.syncId, sync: true, syncName: 'Old', syncRename: true });
Z.clearProfileSync(work);
eq('turned off: its settings and the old per-notebook cells are gone; the other profile still syncs', [Z.profileSync(work), ['syncServer', 'syncKey', 'syncId', 'sync', 'syncName', 'syncRename'].map((c) => deviceStore.getCell(PROFILES, work, c) ?? null), Z.profileSync(FIRST_PROFILE_ID)], [null, [null, null, null, null, null, null], settingsA]);
Z.clearProfileSync('gone');
eq('clearing a profile that isn’t here: nothing happens', hasProfile('gone'), false);
Z.clearProfileSync(FIRST_PROFILE_ID);

// ---------- against the real server ----------

const tmp = mkdtempSync(join(tmpdir(), 'notit-sync-check-'));
const quiet = { log: { warn() {}, error() {} } };
const server = createSyncServer(configFromEnv({ DATA_DIR: tmp, WEB_DIR: tmp, NEW_ACCOUNTS_PER_DAY: '100' }), quiet);
const base = `http://127.0.0.1:${await server.listen(0)}`;

// What the app around the data does when the synced profile replaces this one's pages: stops saving, writes the
// profile's storage, loads the window again (here: the written content into the store, and sync started anew).
const steps: string[] = [];
const written = new Map<string, MergeableContent>();
let writeFails = false;
setProfileStorage({
  read: async () => null,
  remove: async () => {},
  write: async (id, c) => {
    if (writeFails) throw new Error('disk full');
    steps.push(`write ${id}`);
    written.set(id, c);
  },
});
const stops: (() => void)[] = [];
const startSyncHere = () => stops.push(S.startSync({ debounceMs: 10, minRetryMs: 20, maxRetryMs: 200 }));
const stopSyncHere = () => stops.splice(0).forEach((s) => s());
setProfileApp({
  leave: () => {
    steps.push('leave');
  },
  saveDevice: async () => void steps.push('save device'),
  open: async (id, path) => {
    steps.push(`open ${id} ${path}`);
    // The window loads again: the profile as saved, a new sync.
    stopSyncHere();
    store.setMergeableContent(written.get(id) ?? createMergeableStore().getMergeableContent());
    localStore.setValues({ pristine: false });
    startSyncHere();
  },
});
const backups: string[] = [];
g.__backupIO = {
  saveSafetyBackup: async (_b: Uint8Array, name: string) => {
    backups.push(name.replace(/\d{4}-\d\d-\d\d-\d{6}/, 'DATE'));
    return { ok: true, location: `Backups/${name}` };
  },
};
/** This device's notes: fresh (the untouched welcome space) or with pages of its own. */
const freshDevice = () => {
  stopSyncHere();
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  localStore.delValues();
  setCurrentProfile(FIRST_PROFILE_ID);
  Z.clearProfileSync(FIRST_PROFILE_ID);
  seedFirstRun();
};
const withOwnPages = () => {
  freshDevice();
  M.addBlock(String(store.getCell('spaces', M.liveSpaceIds()[0], 'rootPageId')), undefined, { type: 'text', text: 'my own page' });
  localStore.setValue('pristine', false);
};
let calls = 0;
S.setSyncFetch((async (...a: Parameters<typeof fetch>) => {
  calls++;
  return fetch(...a);
}) as typeof fetch);
try {
  freshDevice();
  eq('turn on: words that aren’t a key', await S.turnOnSync(base, 'an old access key', true), { error: 'A sync key has 24 words – this has 4.' });
  eq('turn on: unreachable server', await S.turnOnSync('http://127.0.0.1:9', createSyncKey(), true), { error: 'Can’t reach 127.0.0.1:9 – retrying in the background.' });
  eq('turn on: a key this server doesn’t know', await S.turnOnSync(base, createSyncKey(), false), { error: 'This sync key isn’t known on this server. Check the words – or the server, if you use your own.' });
  eq('nothing saved after failures', Z.profileSync(), null);

  // ---- Create sync key: this profile goes up ----
  const key = createSyncKey();
  withOwnPages();
  startSyncHere();
  eq('sync off: status off', status()[0], 'off');
  eq('create a key: done', await S.turnOnSync(base, key, true), { done: true });
  const mine = Z.profileSync()!;
  eq('saved for this profile: tidy server, the words, its server id', [mine.server, mine.key, /^[0-9a-f]{32}$/.test(mine.syncId)], [base, key, true]);
  eq('…not for the other profile', Z.profileSync(work), null);
  eq('this profile syncs', await until(() => status()[0] === 'synced'), true);
  const other = await connect(base, key);
  const remote = await other.listProfiles();
  eq('on the server: one profile, by this profile’s name', remote.map((r) => [r.id, r.name]), [[mine.syncId, 'My notes']]);
  // The other device's copy gets this profile's pages.
  const os = createMergeableStore('other');
  const otherImages = new Map<string, Blob>();
  const otherSync = other.syncProfile(mine.syncId, os, {
    debounceMs: 10,
    images: { local: { has: async (n) => otherImages.has(n), read: async (n) => otherImages.get(n) ?? null, write: async (n, b) => void otherImages.set(n, new Blob([b])), onAdded: () => () => {} }, minRetryMs: 20, maxRetryMs: 100, debounceMs: 10 },
  });
  eq('the other device gets this profile’s pages', await until(() => Object.values(os.getTable('blocks')).some((b) => b.text === 'my own page')), true);

  // ---- Live both ways ----
  const myBlock = Object.entries(store.getTable('blocks')).find(([, b]) => b.text === 'my own page')![0];
  os.setCell('blocks', myBlock, 'text', 'edited elsewhere');
  eq('live: another device’s edit arrives', await until(() => store.getCell('blocks', myBlock, 'text') === 'edited elsewhere', 3000), true);
  store.setCell('blocks', myBlock, 'text', 'edited here');
  eq('live: this device’s edit reaches the other', await until(() => os.getCell('blocks', myBlock, 'text') === 'edited here', 3000), true);
  const pic = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
  const picName = `${createHash('sha256').update(pic).digest('hex')}.png`;
  const mineImages = new Map<string, Blob>([[picName, new Blob([pic])]]);
  const images: ImageStore = { has: async (n) => mineImages.has(n), read: async (n) => mineImages.get(n) ?? null, write: async (n, b) => void mineImages.set(n, new Blob([b])), onAdded: () => () => {} };
  g.__setImageStore(images);
  stopSyncHere();
  startSyncHere();
  store.setRow('blocks', 'img', { pageId: String(store.getCell('blocks', myBlock, 'pageId')), type: 'image', image: `img:${picName}`, order: 9, createdAt: 2, updatedAt: 2 });
  eq('images: this device’s picture reaches the other device', await until(() => otherImages.has(picName)), true);
  g.__setImageStore(null);
  const u = await S.syncUsage();
  eq('usage: bytes used of 1 GB', ['used' in u && u.used > 0, 'quota' in u && u.quota], [true, 1024 * MB]);

  // ---- Another profile here stays off and silent ----
  stopSyncHere();
  setCurrentProfile(work);
  calls = 0;
  startSyncHere();
  await sleep(300);
  eq('the other profile: off, and it sends nothing', [status()[0], calls], ['off', 0]);
  eq('one key = one profile: the key of “My notes” is refused for “Work”', await S.turnOnSync(base, key, false), { error: 'This sync key already belongs to the profile “My notes” on this device. One sync key is for one profile.' });
  eq('…nothing saved', Z.profileSync(work), null);
  stopSyncHere();
  setCurrentProfile(FIRST_PROFILE_ID);

  // ---- I have a sync key, on a fresh device: the synced profile replaces the untouched welcome space ----
  otherSync.stop();
  // The account's profile also holds a sub-page whose owner block didn't make it (the repair re-homes it).
  const orphan = 'orphanpage00000000';
  os.setRow('pages', orphan, { spaceId: String(store.getCell('pages', String(store.getCell('blocks', myBlock, 'pageId')), 'spaceId')), parentBlockId: 'missing-block', title: 'Lost?', createdAt: 1, updatedAt: 1 });
  os.setRow('blocks', 'orphan-b', { pageId: orphan, type: 'text', text: 'keep me', indent: 0, order: 1, createdAt: 1, updatedAt: 1 });
  const otherSync2 = other.syncProfile(mine.syncId, os, { debounceMs: 10 });
  await sleep(300);
  freshDevice();
  const welcome = M.liveSpaceIds();
  steps.length = 0;
  backups.length = 0;
  eq('a key from another device, untouched profile: replaced silently', await S.turnOnSync(`${base}/`, key.toUpperCase().replace(/ /g, '\n'), false), { done: true });
  eq('…no question, no backup: stop saving, write, settings, reload at Settings', [steps, backups], [['leave', 'write main', 'save device', 'open main /settings'], []]);
  eq('…the synced profile is here, the welcome space isn’t', [M.liveSpaceIds().some((s) => welcome.includes(s)), store.getCell('blocks', myBlock, 'text')], [false, 'edited here']);
  eq('…syncing as the account’s profile', [Z.profileSync()?.syncId, await until(() => status()[0] === 'synced')], [mine.syncId, true]);
  eq('…the orphaned sub-page is re-homed with its content', await until(() => M.isPageAlive(orphan) && !M.treeNeedsRepair()), true);
  os.setCell('blocks', myBlock, 'text', 'after joining');
  eq('…and live from then on', await until(() => store.getCell('blocks', myBlock, 'text') === 'after joining', 3000), true);
  otherSync2.stop();

  // ---- I have a sync key, in a profile with pages of its own: asked first ----
  withOwnPages();
  startSyncHere();
  steps.length = 0;
  const asked = await S.turnOnSync(base, key, false);
  eq('pages of its own: the question, nothing done yet', ['askReplace' in asked, steps, Z.profileSync()], [true, [], null]);
  if ('askReplace' in asked) asked.cancel();
  eq('Cancel: nothing changed, sync stays off', [steps, Z.profileSync(), Object.values(store.getTable('blocks')).some((b) => b.text === 'my own page'), status()[0]], [[], null, true, 'off']);
  g.__backupIO.saveSafetyBackup = async () => ({ ok: false, reason: 'cancelled' });
  const asked2 = await S.turnOnSync(base, key, false);
  eq('Replace, but the backup can’t be saved: nothing replaced', ['askReplace' in asked2 && (await asked2.replace()), steps, Z.profileSync()], ['The backup of “My notes” couldn’t be saved. Nothing was replaced.', [], null]);
  g.__backupIO.saveSafetyBackup = async (_b: Uint8Array, name: string) => {
    backups.push(name.replace(/\d{4}-\d\d-\d\d-\d{6}/, 'DATE'));
    return { ok: true, location: `Backups/${name}` };
  };
  writeFails = true;
  const asked3 = await S.turnOnSync(base, key, false);
  eq('Replace, but writing fails: said so, no sync settings', ['askReplace' in asked3 && (await asked3.replace()), Z.profileSync()], ['The synced profile couldn’t be saved on this device, so nothing was replaced.', null]);
  writeFails = false;
  steps.length = 0;
  backups.length = 0;
  const asked4 = await S.turnOnSync(base, key, false);
  eq('Replace: a backup first (like Back up now), then the synced profile', ['askReplace' in asked4 && (await asked4.replace()), backups, steps], [null, ['notit-My-notes-auto-DATE.zip'], ['leave', 'write main', 'save device', 'open main /settings']]);
  eq('…its pages are the synced ones, syncing', [Object.values(store.getTable('blocks')).some((b) => b.text === 'my own page'), store.getCell('blocks', myBlock, 'text'), await until(() => status()[0] === 'synced')], [false, 'after joining', true]);

  // ---- Deleted from the server elsewhere: said so ----
  await other.deleteRemoteProfile(mine.syncId);
  store.setCell('blocks', myBlock, 'text', 'after it was deleted');
  eq('gone from the server: not syncing, in plain words', await until(() => status()[0] === 'error' && status()[1] === 'This profile isn’t on the sync server any more.'), true);

  // ---- An account with a key but no profile yet: this profile goes up; with two, the first is taken ----
  const emptyKey = createSyncKey();
  (await connect(base, emptyKey, { create: true })).close();
  withOwnPages();
  startSyncHere();
  steps.length = 0;
  eq('an empty account: this profile goes up, no question', [await S.turnOnSync(base, emptyKey, false), steps], [{ done: true }, []]);
  eq('…and syncs', await until(() => status()[0] === 'synced'), true);
  const up = await connect(base, emptyKey);
  eq('…on the server by its name', (await up.listProfiles()).map((r) => [r.id, r.name]), [[Z.profileSync()!.syncId, 'My notes']]);
  S.turnOffSync();
  const extra = await up.createRemoteProfile('Old test data');
  freshDevice();
  eq('an account with two profiles: the first in the server’s order', [await S.turnOnSync(base, emptyKey, false), Z.profileSync()?.syncId !== extra.id, (await up.listProfiles()).length], [{ done: true }, true, 2]);
  up.close();

  // ---- Turn off: the notes stay, nothing syncs ----
  S.turnOffSync();
  eq('turned off: status off, settings gone, notes kept', [await until(() => status()[0] === 'off'), Z.profileSync(), M.liveSpaceIds().length > 0], [true, null, true]);

  // ---- Delete everything on the server ----
  freshDevice();
  startSyncHere();
  const gone = createSyncKey();
  eq('new key', await S.turnOnSync(base, gone, true), { done: true });
  eq('delete everything', await S.deleteEverything(), null);
  eq('sync off afterwards', Z.profileSync(), null);
  let unknown = '';
  try {
    await connect(base, gone);
  } catch (e) {
    unknown = String((e as { kind?: string }).kind);
  }
  eq('the key no longer works there', unknown, 'unknown-key');
  eq('usage with sync off', await S.syncUsage(), { error: 'Sync is off for this profile. Turn it on in Settings → Sync.' });
  eq('delete everything with sync off', await S.deleteEverything(), 'Sync is off for this profile. Turn it on in Settings → Sync.');
  other.close();

  // ---- Unreachable: offline, in plain words ----
  Z.saveProfileSync(FIRST_PROFILE_ID, { server: 'http://127.0.0.1:9', key: createSyncKey(), syncId: 'cd'.repeat(16) });
  eq('unreachable: offline', await until(() => status()[0] === 'offline'), true);
  eq('unreachable: the detail', status()[1], 'Can’t reach 127.0.0.1:9 – retrying in the background.');
  Z.clearProfileSync(FIRST_PROFILE_ID);
  eq('off again', await until(() => status()[0] === 'off'), true);

  // ---- A full server: the plain message, and the state "full" ----
  const tiny = createSyncServer(configFromEnv({ DATA_DIR: join(tmp, 'tiny'), WEB_DIR: tmp, QUOTA_MB: '0.002' }), quiet);
  const tinyUrl = `http://127.0.0.1:${await tiny.listen(0)}`;
  store.setRow('blocks', 'big', { pageId: String(store.getCell('spaces', M.liveSpaceIds()[0], 'rootPageId')), type: 'text', text: Array.from({ length: 6000 }, () => String.fromCharCode(97 + Math.floor(Math.random() * 26))).join(''), order: 3, createdAt: 3, updatedAt: 3 });
  eq('tiny server: on', await S.turnOnSync(tinyUrl, createSyncKey(), true), { done: true });
  eq('full: error with kind full', await until(() => statusStore.getValue('kind') === 'full'), true);
  eq('full: the state and the plain message', [Z.syncState(true, String(status()[0]), 'full'), status()[1]], ['full', 'Your 2 KB on this sync server is full. Delete images or profiles you no longer need.']);
  S.turnOffSync();
  await tiny.close();

  // ---- A server that takes no new sync keys: said so in plain words ----
  const closed = createSyncServer({ ...configFromEnv({ DATA_DIR: join(tmp, 'closed'), WEB_DIR: tmp }), newAccountsPerDay: 0 }, quiet);
  const closedUrl = `http://127.0.0.1:${await closed.listen(0)}`;
  eq('closed server: plain words', await S.turnOnSync(closedUrl, createSyncKey(), true), { error: 'This sync server doesn’t take new sync keys.' });
  eq('checking a server: plain words too', [await S.checkSyncServer(closedUrl, true), await S.checkSyncServer(base, true)], ['This sync server doesn’t take new sync keys.', null]);
  await closed.close();

  eq('the other fetch was used', calls > 0, true);
  eq('list of profiles intact', listProfiles().length, 2);
} catch (err) {
  fails++;
  console.log('✗ no exception', err);
} finally {
  stopSyncHere();
  S.setSyncFetch(undefined);
  await server.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
