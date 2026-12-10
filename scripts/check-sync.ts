/**
 * The app's sync (src/data/sync.ts): the server address typed in Settings, the saved settings, and startSync()
 * against the real sync server (server/app.mjs, in this process) – the status Settings shows while it connects,
 * syncs, can't reach the server or is stopped; the first sync repairs the merged notes and an untouched welcome
 * space makes way for the account's notes; other devices' edits arrive live; image files go along.
 * (The library underneath: scripts/check-sync-e2ee.ts.)
 *
 *   npm run test:sync
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMergeableStore } from 'tinybase';
import { seedFirstRun } from '@/data/firstRun';
import { localStore, statusStore } from '@/data/local';
import * as M from '@/data/model';
import { store } from '@/data/store';
import { getSyncConfig, normalizeServer, startSync, USER_NAME } from '@/data/sync';
import { connect } from '@/data/syncClient';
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
eq('user names: the Settings rule', ['max', 'm-1_x', '0', 'Max', '-max', 'a'.repeat(33), 'a'.repeat(32), 'ma x'].map((u) => USER_NAME.test(u)), [true, true, true, false, false, false, true, false]);

// ---------- saved settings ----------

localStore.setValues({});
eq('config: nothing saved', getSyncConfig(), null);
localStore.setValues({ syncServer: ' notes.example.com ', syncUser: ' Max ', syncKey: '' });
eq('config: incomplete (no key)', getSyncConfig(), null);
localStore.setValues({ syncServer: ' notes.example.com ', syncUser: ' Max ', syncKey: ' k ' });
eq('config: trimmed, user name in lower case', getSyncConfig(), { server: 'notes.example.com', user: 'max', key: 'k' });

// ---------- startSync ----------

const reset = () => {
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  localStore.setValues({});
};

// An invalid address or key never reaches a server.
{
  reset();
  const stop = startSync({ server: 'ftp://x', user: 'max', key: createSyncKey() });
  eq('invalid address: error status', status(), ['error', 'The server address isn’t valid. Check it in Settings.']);
  stop();
  eq('invalid address: stop → off', status()[0], 'off');
  const stop2 = startSync({ server: 'notes.example.com', user: 'max', key: 'an old access key' });
  await until(() => status()[0] === 'error');
  eq('not a sync key: error in plain words', status(), ['error', 'A sync key has 24 words – this has 4.']);
  stop2();
}

// The server can't be reached: offline, tried again; stopping ends that.
{
  reset();
  let calls = 0;
  const stop = startSync({ server: 'http://127.0.0.1:9', user: 'max', key: createSyncKey() }, {
    fetch: (async (...a: Parameters<typeof fetch>) => {
      calls++;
      return fetch(...a);
    }) as typeof fetch,
    minRetryMs: 20,
    maxRetryMs: 40,
  });
  eq('unreachable: connecting at first', status()[0], 'connecting');
  eq('unreachable: offline, in plain words', await until(() => status()[0] === 'offline'), true);
  eq('unreachable: the detail', status()[1], 'Can’t reach 127.0.0.1:9 – retrying in the background.');
  eq('unreachable: tried again', await until(() => calls >= 3), true);
  stop();
  const n = calls;
  await sleep(100);
  eq('unreachable: nothing after stop, status off', [calls, status()[0]], [n, 'off']);
}

const tmp = mkdtempSync(join(tmpdir(), 'notit-sync-check-'));
const server = createSyncServer(configFromEnv({ DATA_DIR: tmp, WEB_DIR: tmp }), { log: { warn() {}, error() {} } });
const base = `http://127.0.0.1:${await server.listen(0)}`;
try {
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
    images: { local: { has: async (n) => otherImages.has(n), read: async (n) => otherImages.get(n) ?? null, write: async (n, b) => void otherImages.set(n, b), onAdded: () => () => {} }, minRetryMs: 20, maxRetryMs: 100, debounceMs: 10 },
  });
  await sleep(200);

  // This device: fresh, with its welcome space and an image store.
  reset();
  const seed = seedFirstRun()!;
  const pic = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
  const picName = `${createHash('sha256').update(pic).digest('hex')}.png`;
  const mine = new Map<string, Blob>([[picName, new Blob([pic])]]);
  const local: ImageStore = { has: async (n) => mine.has(n), read: async (n) => mine.get(n) ?? null, write: async (n, b) => void mine.set(n, b), onAdded: () => () => {} };
  g.__setImageStore(local);
  const seen: string[] = [];
  const unwatch = statusStore.addValueListener('status', (_s, _id, v) => seen.push(String(v)));
  // The key as typed: any case, line breaks.
  const stop = startSync({ server: `${base}/`, user: 'max', key: key.toUpperCase().replace(/ /g, '\n') }, { debounceMs: 10 });
  eq('first sync: synced', await until(() => status()[0] === 'synced' && M.liveSpaceIds().includes('acct')), true);
  statusStore.delListener(unwatch);
  eq('first sync: connecting → syncing → synced', seen.slice(0, 3), ['connecting', 'syncing', 'synced']);
  eq('first sync: the welcome space is in the Trash', [M.liveSpaceIds(), !!store.getCell('spaces', seed, 'trashedAt')], [['acct'], true]);
  eq('first sync: the orphaned sub-page is re-homed with its content', [M.isPageAlive(orphan), M.liveBlockIds(orphan).map((id) => M.getBlock(id)?.text)], [true, ['keep me']]);
  eq('first sync: nothing left to repair', M.treeNeedsRepair(), false);
  eq('first sync: it used the account’s notebook (no second one)', (await other.listNotebooks()).length, 1);
  eq('the other device gets the trashed welcome space and the repair', await until(() => !!os.getCell('spaces', seed, 'trashedAt') && !!os.getCell('pages', orphan, 'parentBlockId') && os.getCell('pages', orphan, 'parentBlockId') !== 'acct-b'), true);

  // Live: the other device's edits arrive.
  os.setCell('blocks', 'acct-b', 'text', 'edited elsewhere');
  eq('live: another device’s edit arrives', await until(() => store.getCell('blocks', 'acct-b', 'text') === 'edited elsewhere', 3000), true);

  // Images: one added here reaches the other device.
  store.setRow('blocks', 'img', { pageId: 'acct-root', type: 'image', image: `img:${picName}`, order: 2, createdAt: 2, updatedAt: 2 });
  eq('images: this device’s picture reaches the other device', await until(() => otherImages.has(picName)), true);

  stop();
  eq('stop: off', status()[0], 'off');
  os.setCell('blocks', 'acct-b', 'text', 'after stop');
  await sleep(300);
  eq('stop: nothing arrives any more', store.getCell('blocks', 'acct-b', 'text'), 'edited elsewhere');
  otherSync.stop();
  other.close();
  g.__setImageStore(null);

  // A server that takes no new sync keys: said so in plain words.
  const closed = createSyncServer({ ...configFromEnv({ DATA_DIR: join(tmp, 'closed'), WEB_DIR: tmp }), newAccountsPerDay: 0 }, { log: { warn() {}, error() {} } });
  const closedUrl = `http://127.0.0.1:${await closed.listen(0)}`;
  reset();
  const stop3 = startSync({ server: closedUrl, user: 'max', key: createSyncKey() });
  await until(() => status()[0] === 'error');
  eq('closed server: error in plain words', status(), ['error', 'This sync server doesn’t take new sync keys.']);
  stop3();
  await closed.close();
} catch (err) {
  fails++;
  console.log('✗ no exception', err);
} finally {
  await server.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
