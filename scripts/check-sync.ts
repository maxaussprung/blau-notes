/**
 * Sync checks (src/data/sync.ts): the server address typed in Settings, the saved settings, and the status the
 * Settings screen shows while a connection opens, exchanges, drops, is refused or stopped – on a fake socket and a
 * fake synchronizer (scripts/model-test/hooks.mjs routes both to globalThis). After the first exchange the merged
 * notes are repaired and an untouched welcome space makes way for the account's notes.
 *
 *   npm run test:sync
 */
import { createMergeableStore } from 'tinybase';
import { seedFirstRun } from '@/data/firstRun';
import { localStore, statusStore } from '@/data/local';
import * as M from '@/data/model';
import { store } from '@/data/store';
import { getSyncConfig, normalizeServer, startSync, USER_NAME } from '@/data/sync';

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
const status = () => [statusStore.getValue('status'), statusStore.getValue('detail')];
// Image requests (method, url, Authorization) – a server that stores images and has every file.
const fetched: [string, string, string][] = [];
g.fetch = async (url: string, init: RequestInit) => {
  fetched.push([String(init.method), url, String((init.headers as Record<string, string>).Authorization)]);
  return new Response(null, { status: 200, headers: { 'X-Notit-Images': '1' } });
};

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
eq('user names: the server’s rule', ['max', 'm-1_x', '0', 'Max', '-max', 'a'.repeat(33), 'a'.repeat(32), 'ma x'].map((u) => USER_NAME.test(u)), [true, true, true, false, false, false, true, false]);

// ---------- saved settings ----------

localStore.setValues({});
eq('config: nothing saved', getSyncConfig(), null);
localStore.setValues({ syncServer: ' notes.example.com ', syncUser: ' Max ', syncKey: '' });
eq('config: incomplete (no key)', getSyncConfig(), null);
localStore.setValues({ syncServer: ' notes.example.com ', syncUser: ' Max ', syncKey: ' k ' });
eq('config: trimmed, user name in lower case', getSyncConfig(), { server: 'notes.example.com', user: 'max', key: 'k' });

// ---------- the connection ----------

type Listener = (e: any) => void;
class FakeSocket {
  static last: FakeSocket;
  readyState = 0;
  listeners: Record<string, Listener[]> = {};
  reconnects = 0;
  closed = false;
  constructor(public url: string, public protocols: string[], public options: Record<string, number>) {
    FakeSocket.last = this;
  }
  addEventListener(type: string, l: Listener) {
    (this.listeners[type] ??= []).push(l);
  }
  emit(type: string, e: any = {}) {
    if (type === 'open') this.readyState = 1;
    if (type === 'close') this.readyState = 3;
    for (const l of this.listeners[type] ?? []) l(e);
  }
  reconnect() {
    this.reconnects++;
  }
  close() {
    this.closed = true;
    this.readyState = 3;
  }
}
g.__ReconnectingWebSocket = FakeSocket;

type Sync = { loads: number; saves: number; destroyed: boolean; onMessage?: () => void };
let behaviour: { create?: 'fail'; load?: (n: number) => void | Promise<void>; hold?: Promise<void> } = {};
let syncs: Sync[] = [];
g.__createWsSynchronizer = async (s: unknown, ws: FakeSocket, _timeout: number, _send: unknown, onMessage: () => void) => {
  if (s !== store || ws !== FakeSocket.last) throw new Error('wrong store or socket');
  await behaviour.hold;
  if (behaviour.create === 'fail') throw new Error('socket closed while creating');
  const rec: Sync = { loads: 0, saves: 0, destroyed: false, onMessage };
  syncs.push(rec);
  return {
    async startSync() {},
    async load() {
      rec.loads++;
      await behaviour.load?.(rec.loads);
    },
    async save() {
      rec.saves++;
    },
    destroy() {
      rec.destroyed = true;
    },
  };
};
const reset = () => {
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  localStore.setValues({});
  behaviour = {};
  syncs = [];
};

// An invalid address never opens a socket.
{
  reset();
  FakeSocket.last = undefined as any;
  const stop = startSync({ server: 'ftp://x', user: 'max', key: 'k' });
  eq('invalid address: error status', status(), ['error', 'The server address isn’t valid. Check it in Settings.']);
  eq('invalid address: no socket', FakeSocket.last, undefined);
  stop();
  eq('invalid address: stop → off', status()[0], 'off');
}

// First sync on a fresh device: the account's notes arrive, a sub-page they bring without its owner block is
// re-homed, and the untouched welcome space goes to the Trash.
{
  reset();
  const seed = seedFirstRun()!;
  let orphan = '';
  behaviour.load = (n) => {
    if (n > 1) return;
    const other = createMergeableStore();
    other.setRow('spaces', 'acct', { rootPageId: 'acct-root', order: 1, color: '', createdAt: 1 });
    other.setRow('pages', 'acct-root', { spaceId: 'acct', parentBlockId: '', title: 'Account', createdAt: 1, updatedAt: 1 });
    other.setRow('blocks', 'acct-b', { pageId: 'acct-root', type: 'text', text: 'synced note', indent: 0, order: 1, createdAt: 1, updatedAt: 1 });
    // A sub-page whose owner block didn't make it (another device converted it while offline).
    orphan = 'orphanpage00000000';
    other.setRow('pages', orphan, { spaceId: 'acct', parentBlockId: 'acct-b', title: 'Lost?', createdAt: 1, updatedAt: 1 });
    other.setRow('blocks', 'orphan-b', { pageId: orphan, type: 'text', text: 'keep me', indent: 0, order: 1, createdAt: 1, updatedAt: 1 });
    store.merge(other);
  };
  const stop = startSync({ server: 'https://Notes.Example.com/base/', user: 'max m', key: 'a&b=c' });
  const ws = FakeSocket.last;
  eq('connect: status connecting', status()[0], 'connecting');
  eq('connect: socket url (wss, user and key encoded)', ws.url, 'wss://notes.example.com/base/u/max%20m?key=a%26b%3Dc');
  eq('connect: gives up "connecting" after the timeout', ws.options.connectionTimeout, 8000);
  eq('connect: no synchronizer before the socket is open', syncs.length, 0);
  ws.emit('open');
  await tick();
  await tick();
  eq('open: one synchronizer, loaded then saved', syncs.map((s) => [s.loads, s.saves]), [[1, 1]]);
  eq('first exchange: synced', status()[0], 'synced');
  eq('first exchange: the welcome space is in the Trash', [M.liveSpaceIds(), !!store.getCell('spaces', seed, 'trashedAt')], [['acct'], true]);
  eq('first exchange: the orphaned sub-page is re-homed with its content', [M.isPageAlive(orphan), M.liveBlockIds(orphan).map((id) => M.getBlock(id)?.text)], [true, ['keep me']]);
  eq('first exchange: nothing left to repair', M.treeNeedsRepair(), false);

  // The connection drops and comes back: everything is exchanged again on the same synchronizer.
  ws.emit('close', { code: 1006 });
  eq('drop: offline, retrying', status(), ['offline', 'Can’t reach notes.example.com – retrying in the background.']);
  ws.emit('open');
  eq('reconnect: syncing again', status()[0], 'syncing');
  await tick();
  await tick();
  eq('reconnect: same synchronizer, second exchange', syncs.map((s) => [s.loads, s.saves]), [[2, 2]]);
  eq('reconnect: synced', status()[0], 'synced');

  // Incoming messages schedule the (debounced) live repair; stopping cancels it.
  syncs[0].onMessage?.();
  stop();
  eq('stop: off, socket closed, synchronizer destroyed', [status()[0], ws.closed, syncs[0].destroyed], ['off', true, true]);
  ws.emit('close', { code: 1000 });
  ws.emit('error');
  eq('stop: later socket events change nothing', status()[0], 'off');
}

// Wrong user or key: refused, and the errors that follow don't turn it into "offline".
{
  reset();
  const stop = startSync({ server: 'notes.example.com', user: 'max', key: 'wrong' });
  const ws = FakeSocket.last;
  ws.emit('close', { code: 1008 });
  eq('refused: status', status(), ['refused', 'The server refused this user name or access key.']);
  ws.emit('error');
  eq('refused: stays refused after an error', status()[0], 'refused');
  stop();
}

// The server is unreachable: offline (not "connecting" forever).
{
  reset();
  const stop = startSync({ server: 'notes.example.com', user: 'max', key: 'k' });
  FakeSocket.last.emit('error');
  eq('unreachable: offline', status()[0], 'offline');
  stop();
}

// The exchange fails half-way: offline, and the socket reconnects (which exchanges again).
{
  reset();
  behaviour.load = () => Promise.reject(new Error('timeout'));
  const stop = startSync({ server: 'notes.example.com', user: 'max', key: 'k' });
  const ws = FakeSocket.last;
  ws.emit('open');
  await tick();
  await tick();
  eq('failed exchange: offline, not stuck on syncing', status()[0], 'offline');
  eq('failed exchange: reconnects', ws.reconnects, 1);
  stop();
}

// Creating the synchronizer fails (the socket closed meanwhile): offline and reconnect.
{
  reset();
  behaviour.create = 'fail';
  const stop = startSync({ server: 'notes.example.com', user: 'max', key: 'k' });
  const ws = FakeSocket.last;
  ws.emit('open');
  await tick();
  eq('create failed: offline + reconnect', [status()[0], ws.reconnects], ['offline', 1]);
  // Next open creates it again.
  behaviour.create = undefined;
  ws.emit('open');
  await tick();
  await tick();
  eq('create failed: the next open syncs', [syncs.length, status()[0]], [1, 'synced']);
  stop();
}

// Stopped while the synchronizer is still being created: it is destroyed as soon as it exists.
{
  reset();
  let release!: () => void;
  behaviour.hold = new Promise<void>((r) => (release = r));
  const stop = startSync({ server: 'notes.example.com', user: 'max', key: 'k' });
  FakeSocket.last.emit('open');
  FakeSocket.last.emit('open'); // a second open while creating doesn't create a second one
  stop();
  release();
  await tick();
  await tick();
  eq('stopped while creating: destroyed, nothing loaded, status off', syncs.map((s) => [s.destroyed, s.loads]), [[true, 0]]);
  eq('stopped while creating: off', status()[0], 'off');
}

// No answer at all: after the connect timeout the status says so.
{
  reset();
  const realSetTimeout = globalThis.setTimeout;
  const pending: (() => void)[] = [];
  (globalThis as any).setTimeout = (fn: () => void, ms: number) => {
    if (ms >= 8000) pending.push(fn);
    return realSetTimeout(() => {}, 0);
  };
  const stop = startSync({ server: 'notes.example.com', user: 'max', key: 'k' });
  globalThis.setTimeout = realSetTimeout;
  eq('no answer: still connecting at first', status()[0], 'connecting');
  pending.forEach((fn) => fn());
  eq('no answer: offline after the timeout', status()[0], 'offline');
  stop();
}

// Image files (src/data/imageSync.ts): on a device with an image store, every finished exchange checks the images
// the notes refer to over HTTP – at the same server address, as the same user, with the key as a Bearer token.
// Stopping sync stops that too. (Without an image store, as above, nothing is fetched at all.)
{
  reset();
  eq('images: no image store until set – nothing was fetched so far', fetched.length, 0);
  const name = `${'ab'.repeat(32)}.png`;
  g.__setImageStore({
    has: async () => true,
    read: async () => new Blob([new Uint8Array([1])]),
    write: async () => {},
    onAdded: () => () => {},
  });
  store.setRow('pages', 'p', { spaceId: 's', parentBlockId: '', title: '', createdAt: 1, updatedAt: 1 });
  store.setRow('blocks', 'img', { pageId: 'p', type: 'image', image: `img:${name}`, order: 1, createdAt: 1, updatedAt: 1 });
  const stop = startSync({ server: 'https://Notes.Example.com/base/', user: 'max', key: 'a&b' });
  await tick();
  eq('images: nothing fetched before the first exchange', fetched.length, 0);
  FakeSocket.last.emit('open');
  for (let i = 0; i < 6; i++) await tick();
  eq('images: after the exchange the image is checked on the server', fetched[0], ['HEAD', `https://notes.example.com/base/images/max/${name}`, 'Bearer a&b']);
  stop();
  const n = fetched.length;
  store.setCell('blocks', 'img', 'image', `img:${'cd'.repeat(32)}.png`);
  await new Promise((r) => setTimeout(r, 700));
  eq('images: stopped with sync – a new image reference fetches nothing', fetched.length, n);
  g.__setImageStore(null);
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
