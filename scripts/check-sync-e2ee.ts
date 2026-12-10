/**
 * End-to-end encrypted sync (src/lib/syncKey.ts, src/data/syncClient.ts, src/data/notebookSync.ts) against the real
 * sync server (server/app.mjs, started in this process):
 *  - the sync key: words ↔ bytes, BIP39 test vectors, forgiving input, plain-language errors;
 *  - derivation: fixed test vectors, the same as Node's own HKDF; encryption: round trip, wrong key / context /
 *    damaged bytes fail cleanly;
 *  - accounts and notebooks: create, list (names encrypted), rename, usage, delete, the server sees no plain text;
 *  - two devices converging – both online (live, within a second or two), one offline then catching up, compaction
 *    while one device is behind – and images, encrypted on the server, byte-identical on the other device.
 *
 *   npm run test:e2ee
 */
import { createHash, hkdfSync, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMergeableStore, type MergeableStore } from 'tinybase';
import { decodeContent, encodeContent, newerChanges } from '@/data/notebookSync';
import { checkServer, connect, SyncError, type SyncAccount } from '@/data/syncClient';
import type { ImageStore } from '@/lib/imageStore';
import {
  createSyncKey,
  deriveSyncSecrets,
  newNotebookId,
  open,
  parseSyncKey,
  seal,
  serverImageName,
  syncKeyWords,
} from '@/lib/syncKey';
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits until `fn` is true (or `ms` passed); gives whether it became true. */
const until = async (fn: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await sleep(10);
  }
  return fn();
};
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const enc = new TextEncoder();
const fill = (n: number) => new Uint8Array(32).fill(n);

// ---------- the sync key ----------

{
  const k = createSyncKey();
  const words = k.split(' ');
  eq('a new key: 24 words', words.length, 24);
  const p = parseSyncKey(k);
  eq('a new key reads back', 'key' in p && p.words === k && p.key.length === 32, true);
  eq('two new keys differ', createSyncKey() === k, false);
  let roundTrips = 0;
  for (let i = 0; i < 50; i++) {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const back = parseSyncKey(syncKeyWords(bytes));
    if ('key' in back && hex(back.key) === hex(bytes)) roundTrips++;
  }
  eq('bytes → words → bytes, 50 random keys', roundTrips, 50);
  // BIP39's own test vectors (256 bits).
  eq('BIP39 vector: 32 × 00', syncKeyWords(fill(0)), `${'abandon '.repeat(23)}art`);
  eq('BIP39 vector: 32 × 7f', syncKeyWords(fill(0x7f)), `${'legal winner thank year wave sausage worth useful '.repeat(3)}`.trim().replace(/useful$/, 'title'));
  eq('BIP39 vector: 32 × ff', syncKeyWords(fill(0xff)), `${'zoo '.repeat(23)}vote`);
  const zero = `${'abandon '.repeat(23)}art`;
  const loose = zero
    .split(' ')
    .map((w, i) => `${i + 1}. ${i % 2 ? w.toUpperCase() : w.slice(0, 4)}`)
    .join('\n');
  const lp = parseSyncKey(loose);
  eq('forgiving: numbering, line breaks, capitals, first four letters', 'key' in lp ? [lp.words, hex(lp.key)] : lp, [zero, '00'.repeat(32)]);
  const zoo = parseSyncKey(`${'zoo '.repeat(23)}vote`);
  eq('3-letter words are read whole', 'key' in zoo && hex(zoo.key), 'ff'.repeat(32));
  const err = (t: string) => {
    const r = parseSyncKey(t);
    return 'error' in r ? r.error : 'no error';
  };
  eq('error: empty', err('  '), 'Enter your sync key (24 words).');
  eq('error: 23 words', err(zero.split(' ').slice(1).join(' ')), 'A sync key has 24 words – this has 23.');
  eq('error: not a word', err(zero.replace('art', 'arx')), '“arx” isn’t a word of a sync key. Check its spelling.');
  eq('error: too short to know', err(zero.replace('art', 'ab')), '“ab” isn’t a word of a sync key. Check its spelling.');
  eq('error: a wrong word (checksum)', err(zero.replace('art', 'zoo')), 'One of the words doesn’t fit – check the key word by word.');
}

// ---------- derivation and encryption ----------

{
  const s0 = deriveSyncSecrets(fill(0));
  const s7 = deriveSyncSecrets(fill(0x7f));
  eq('vector (00): auth token', s0.authToken, 'uh99ClcpIF1kI7QV112EnIdIH0ij3Op8DELPO7hOkr8');
  eq('vector (00): account id', s0.accountId, 'd2c65410dce8daf65aaf6b26997d86ccf86037750a93d9a2f74deb92b83a6a9a');
  eq('vector (00): content key', hex(s0.contentKey), 'ff860381f66d89baea4192853e2ecc34fab985c474b08a8bce96f336e42c25fa');
  eq('vector (00): image-name key', hex(s0.imageNameKey), 'bef5a0f61ed189e5f126ded2189ee7e62984551ec4c2bb7db8e259b6061f1445');
  eq('vector (00): an image name on the server', serverImageName(s0.imageNameKey, `${'a'.repeat(64)}.png`), '10c36a767cbe06d8fd333f73bfde874a210f8cc29546b58bf0f9d14616b10aa9');
  eq('vector (7f): auth token', s7.authToken, 'QS6VkEL5CRkfO7CVRQaOoScVR8dD6ckHOFGrqE_2R3U');
  eq('vector (7f): content key', hex(s7.contentKey), 'eb7f2c054b01ee4c9abbdadf09639e91abcc73fae1dcef8c6c970b9f59d378cb');
  const node = (info: string) => hex(new Uint8Array(hkdfSync('sha256', fill(0x7f), enc.encode('notit sync key v1'), enc.encode(info), 32)));
  eq('derivation = Node’s own HKDF-SHA256', [hex(s7.contentKey), hex(s7.imageNameKey)], [node('content key'), node('image names')]);
  eq('account id = SHA-256 of the token', s7.accountId, createHash('sha256').update(s7.authToken).digest('hex'));
  eq('derivation is stable', JSON.stringify(deriveSyncSecrets(fill(0x7f))), JSON.stringify(s7));

  const plain = enc.encode('Einkaufsliste: Milch, Brot');
  const box = seal(s0.contentKey, plain, 'notebook x segment');
  eq('sealed: version byte, 24-byte nonce, tag', [box[0], box.length], [1, 1 + 24 + plain.length + 16]);
  eq('sealed bytes don’t contain the text', Buffer.from(box).includes(Buffer.from('Milch')), false);
  eq('open: round trip', new TextDecoder().decode(open(s0.contentKey, box, 'notebook x segment')!), 'Einkaufsliste: Milch, Brot');
  eq('the same text seals differently each time (random nonce)', hex(seal(s0.contentKey, plain, 'c')) === hex(seal(s0.contentKey, plain, 'c')), false);
  eq('open with the wrong key: null', open(s7.contentKey, box, 'notebook x segment'), null);
  eq('open in another context (another notebook): null', open(s0.contentKey, box, 'notebook y segment'), null);
  const bad = box.slice();
  bad[30] ^= 1;
  eq('open damaged bytes: null', open(s0.contentKey, bad, 'notebook x segment'), null);
  eq('open garbage / too short / other version: null', [open(s0.contentKey, new Uint8Array(10), 'c'), open(s0.contentKey, Uint8Array.of(2, ...box.subarray(1)), 'notebook x segment')], [null, null]);
  eq('notebook ids: 32 hex digits, random', [/^[0-9a-f]{32}$/.test(newNotebookId()), newNotebookId() === newNotebookId()], [true, false]);
}

// ---------- changes between stores ----------

{
  const a = createMergeableStore('a');
  a.setRow('blocks', 'b1', { text: 'one', order: 1 });
  a.setValue('v', 1);
  const base = createMergeableStore('base');
  eq('newer: everything when the base is empty', !!newerChanges(a.getMergeableContent(), base.getMergeableContent()), true);
  base.applyMergeableChanges(a.getMergeableContent());
  eq('newer: nothing when the base has it all', newerChanges(a.getMergeableContent(), base.getMergeableContent()), null);
  a.setCell('blocks', 'b1', 'text', 'two');
  const ch = newerChanges(a.getMergeableContent(), base.getMergeableContent())!;
  eq('newer: just the changed cell', Object.keys((ch[0][0] as any).blocks[0].b1[0]), ['text']);
  const decoded = decodeContent(encodeContent(ch))!;
  base.applyMergeableChanges(decoded);
  eq('encode → decode → apply: the base catches up', [base.getCell('blocks', 'b1', 'text'), newerChanges(a.getMergeableContent(), base.getMergeableContent())], ['two', null]);
  a.setValue('v', 2);
  eq('newer: values too', Object.keys((newerChanges(a.getMergeableContent(), base.getMergeableContent())![1][0]) as object), ['v']);
  eq('decode: not ours → null', [decodeContent(new Uint8Array([1, 2, 3])), decodeContent(encodeContent([1, 2] as never))], [null, null]);
}

// ---------- against the real server ----------

const tmp = mkdtempSync(join(tmpdir(), 'notit-e2ee-'));
const server = createSyncServer({ ...configFromEnv({ DATA_DIR: tmp, WEB_DIR: tmp }), quotaBytes: 2 * 1024 * 1024 }, { log: { warn() {}, error() {} } });
const port: number = await server.listen(0);
const url = `http://127.0.0.1:${port}`;
const dbBytes = () => Buffer.concat(['sync.db', 'sync.db-wal'].map((f) => { try { return readFileSync(join(tmp, f)); } catch { return Buffer.alloc(0); } }));

/** fetch that can be cut off, like a device going offline. */
const network = () => {
  const n = {
    offline: false,
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (n.offline) throw new TypeError('fetch failed');
      return fetch(input, init);
    }) as typeof fetch,
  };
  return n;
};
const memoryImages = () => {
  const files = new Map<string, Blob>();
  const local: ImageStore = { has: async (n) => files.has(n), read: async (n) => files.get(n) ?? null, write: async (n, b) => void files.set(n, b), onAdded: () => () => {} };
  return { files, local };
};
const opts = (extra: Record<string, unknown> = {}) => ({ debounceMs: 10, minRetryMs: 20, maxRetryMs: 200, ...extra });
const text = (s: MergeableStore, id: string) => s.getCell('blocks', id, 'text');
/** Key order differs with the order things arrived in: compare sorted. */
const canon = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canon)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])]))
      : v;
const same = (a: MergeableStore, b: MergeableStore) => JSON.stringify(canon(a.getContent())) === JSON.stringify(canon(b.getContent()));
const errorOf = async (p: Promise<unknown>) => p.then(() => 'no error', (e) => (e instanceof SyncError ? `${e.kind}: ${e.message}` : String(e)));

const key = createSyncKey();
const accounts: SyncAccount[] = [];
try {
  // ---------- connecting ----------
  eq('connect: an invalid key', await errorOf(connect(url, 'hello world')), 'invalid-key: A sync key has 24 words – this has 2.');
  eq('connect: an invalid address', await errorOf(connect('ftp://x', key)), 'invalid-address: Use an http(s):// or ws(s):// address, or just the host name.');
  eq('connect: a key the server doesn’t know', await errorOf(connect(url, key)), 'unknown-key: This sync key isn’t known on this server.');
  eq('connect: offline', await errorOf(connect('http://127.0.0.1:9', key)), 'offline: Can’t reach 127.0.0.1:9 – retrying in the background.');
  const notServer = (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch;
  eq('connect: something that isn’t a sync server', await errorOf(connect('https://example.com', key, { fetch: notServer })), 'not-a-server: example.com doesn’t answer like a Notit sync server. Check the address.');
  eq('checkServer: there, takes new keys', await errorOf(checkServer(url, { create: true })), 'no error');
  eq('checkServer: offline', await errorOf(checkServer('http://127.0.0.1:9')), 'offline: Can’t reach 127.0.0.1:9. Check your connection – sync can only be turned on while the server is reachable.');
  eq('checkServer: an invalid address', await errorOf(checkServer('ftp://x')), 'invalid-address: Use an http(s):// or ws(s):// address, or just the host name.');
  eq('checkServer: not a sync server', await errorOf(checkServer('https://example.com', { fetch: notServer })), 'not-a-server: example.com doesn’t answer like a Notit sync server. Check the address.');
  const closedServer = (async () => new Response(JSON.stringify({ notit: 1, newKeys: false }), { headers: { 'X-Notit-Sync': '1' } })) as typeof fetch;
  eq('checkServer: no new keys taken', await errorOf(checkServer('https://example.com', { create: true, fetch: closedServer })), 'closed: This sync server doesn’t take new sync keys.');
  eq('checkServer: an existing key may still be entered there', await errorOf(checkServer('https://example.com', { fetch: closedServer })), 'no error');

  const netA = network();
  const netB = network();
  const A = await connect(url, key, { create: true, fetch: netA.fetch, liveRetryMs: [20, 200] });
  const B = await connect(`${url}/`, key.toUpperCase(), { fetch: netB.fetch, liveRetryMs: [20, 200] });
  accounts.push(A, B);
  eq('connect: the same account on both devices', [A.accountId === B.accountId, A.accountId], [true, deriveSyncSecrets((parseSyncKey(key) as { key: Uint8Array }).key).accountId]);

  // ---------- notebooks ----------
  let listChanged = 0;
  B.onNotebooksChanged(() => listChanged++);
  await sleep(100); // B's long-poll is waiting
  const work = await A.createRemoteNotebook('Arbeit – geheim');
  const listed = await B.listNotebooks();
  eq('notebooks: B lists A’s new notebook with its name', listed.map((n) => [n.id, n.name]), [[work.id, 'Arbeit – geheim']]);
  eq('notebooks: B is told the list changed', await until(() => listChanged > 0, 3000), true);
  await A.renameRemoteNotebook(work.id, 'Arbeit (privat)');
  eq('notebooks: renamed', (await B.listNotebooks())[0].name, 'Arbeit (privat)');
  eq('notebooks: the server never saw a name', [dbBytes().includes(Buffer.from('Arbeit')), dbBytes().includes(Buffer.from('privat'))], [false, false]);

  // ---------- two devices online ----------
  const sa = createMergeableStore('deviceA');
  const sb = createMergeableStore('deviceB');
  sa.setRow('blocks', 'a1', { text: 'Rezept: Pflaumenkuchen', order: 1 });
  sb.setRow('blocks', 'b1', { text: 'von B, offline geschrieben', order: 2 });
  const statusA: string[] = [];
  const statusB: [string, string][] = [];
  const imgA = memoryImages();
  const imgB = memoryImages();
  const syncA = A.syncNotebook(work.id, sa, opts({ onStatus: (s: string) => statusA.push(s), images: { local: imgA.local, minRetryMs: 20, maxRetryMs: 100, debounceMs: 10 } }));
  let mergedB = 0;
  let firstB = 0;
  const syncB = B.syncNotebook(work.id, sb, opts({ onStatus: (s: string, d: string) => statusB.push([s, d]), onMerged: (first: boolean) => (first ? firstB++ : mergedB++), images: { local: imgB.local, minRetryMs: 20, maxRetryMs: 100, debounceMs: 10 } }));
  eq('both: what each wrote before syncing reaches the other', await until(() => text(sb, 'a1') === 'Rezept: Pflaumenkuchen' && text(sa, 'b1') === 'von B, offline geschrieben'), true);
  eq('status: connecting → syncing → synced', statusA.slice(0, 3), ['connecting', 'syncing', 'synced']);
  eq('onMerged: once with first = true', firstB, 1);
  const t0 = Date.now();
  sa.setCell('blocks', 'a1', 'text', 'Rezept: Zwetschgendatschi');
  eq('live: an edit on A shows on B within 2 s', await until(() => text(sb, 'a1') === 'Rezept: Zwetschgendatschi', 2000) && Date.now() - t0 < 2000, true);
  eq('live: onMerged after the first pull too', mergedB > 0, true);
  sa.setCell('blocks', 'a1', 'order', 5);
  sb.setCell('blocks', 'b1', 'text', 'B, both at once');
  eq('both edit at once: they converge', await until(() => same(sa, sb) && sa.getCell('blocks', 'a1', 'order') === 5 && text(sa, 'b1') === 'B, both at once'), true);
  eq('the server never saw the text', [dbBytes().includes(Buffer.from('Zwetschgen')), dbBytes().includes(Buffer.from('both at once'))], [false, false]);

  // ---------- images ----------
  const pic = crypto.getRandomValues(new Uint8Array(5000));
  const picName = `${createHash('sha256').update(pic).digest('hex')}.png`;
  imgA.files.set(picName, new Blob([pic]));
  sa.setRow('blocks', 'img', { type: 'image', image: `img:${picName}`, order: 9 });
  eq('images: A’s picture reaches B', await until(() => imgB.files.has(picName)), true);
  eq('images: byte-identical, with its type', [Buffer.from(await imgB.files.get(picName)!.arrayBuffer()).equals(Buffer.from(pic)), imgB.files.get(picName)!.type], [true, 'image/png']);
  eq('images: stored encrypted (not the picture, not its name)', [dbBytes().includes(Buffer.from(pic.subarray(100, 200))), dbBytes().includes(Buffer.from(picName.slice(0, 64)))], [false, false]);
  const used = await A.usage();
  eq('usage: counts segments and the image', [used.used > 5000, used.quota, used.notebooks], [true, 2 * 1024 * 1024, 1]);

  // ---------- one device offline, then catching up ----------
  netB.offline = true;
  sb.setCell('blocks', 'b1', 'text', 'B offline edit');
  eq('offline: B says so', await until(() => statusB.at(-1)?.[0] === 'offline'), true);
  eq('offline: in plain words', statusB.at(-1)?.[1], `Can’t reach 127.0.0.1:${port} – retrying in the background.`);
  for (let i = 0; i < 5; i++) {
    sa.setRow('blocks', `a-off-${i}`, { text: `A while B is offline ${i}`, order: 10 + i });
    await sleep(30);
  }
  netB.offline = false;
  eq('back online: both converge (A’s edits on B, B’s offline edit on A)', await until(() => same(sa, sb) && text(sa, 'b1') === 'B offline edit' && text(sb, 'a-off-4') === 'A while B is offline 4'), true);
  eq('back online: synced', await until(() => statusB.at(-1)?.[0] === 'synced'), true);

  // ---------- compaction while a device is behind ----------
  syncA.stop();
  const syncA2 = A.syncNotebook(work.id, sa, opts({ compactCount: 3 }));
  await until(() => same(sa, sb));
  netB.offline = true;
  sb.setRow('blocks', 'b-behind', { text: 'written on B while it was behind', order: 99 });
  for (let i = 0; i < 6; i++) {
    sa.setRow('blocks', `a-c-${i}`, { text: `compaction ${i}`, order: 20 + i });
    await sleep(40);
  }
  // A compacts: the segments B hasn't seen are replaced by a snapshot.
  const peek = async () => {
    const r = await fetch(`${url}/v1/notebooks/${work.id}/segments?after=0`, { headers: { Authorization: `Bearer ${deriveSyncSecrets((parseSyncKey(key) as { key: Uint8Array }).key).authToken}` } });
    return ((await r.json()) as { segments: { kind: string }[] }).segments.map((s) => s.kind);
  };
  eq('compaction: A uploaded a snapshot, older segments are gone', await until(() => false, 300).then(peek).then((k) => k[0] === 'snapshot' && k.filter((x) => x === 'snapshot').length === 1), true);
  netB.offline = false;
  eq('compaction: B, behind, catches up from the snapshot – nothing lost either way', await until(() => same(sa, sb) && text(sa, 'b-behind') === 'written on B while it was behind' && text(sb, 'a-c-5') === 'compaction 5'), true);

  // A third device starting fresh (cursor 0) gets everything from the snapshot on.
  const C = await connect(url, key);
  accounts.push(C);
  const sc = createMergeableStore('deviceC');
  const syncC = C.syncNotebook(work.id, sc, opts());
  eq('a new device gets the whole notebook', await until(() => same(sa, sc)), true);

  // ---------- data it can't read ----------
  const token = deriveSyncSecrets((parseSyncKey(key) as { key: Uint8Array }).key).authToken;
  const other = deriveSyncSecrets(fill(9));
  await fetch(`${url}/v1/notebooks/${work.id}/segments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: seal(other.contentKey, encodeContent([[{ blocks: [{ evil: [{ text: ['x', 'Z'] }, 'Z'] }, 'Z'] }, 'Z'], [{}, ''], 1] as never), `notebook ${work.id} segment`) as BodyInit,
  });
  const statusC: [string, string][] = [];
  syncC.stop();
  const syncC2 = C.syncNotebook(work.id, sc, opts({ onStatus: (s: string, d: string) => statusC.push([s, d]) }));
  eq('another key’s segment: skipped, said in plain words, sync goes on', await until(() => statusC.at(-1)?.[0] === 'synced'), true);
  eq('… the message', statusC.at(-1)?.[1], 'Some synced changes can’t be read with this sync key. They were skipped.');
  eq('… nothing of it got in', sc.getRow('blocks', 'evil'), {});
  syncC2.stop();

  // ---------- full ----------
  const statusFull: [string, string][] = [];
  const syncFull = B.syncNotebook(work.id, sb, opts({ onStatus: (s: string, d: string) => statusFull.push([s, d]) }));
  syncB.stop();
  await until(() => statusFull.at(-1)?.[0] === 'synced');
  sb.setRow('blocks', 'huge', { text: Array.from(randomBytes(3_000_000), (b) => String.fromCharCode(33 + (b % 90))).join(''), order: 1 });
  eq('full: the status says so in plain words', await until(() => statusFull.at(-1)?.[0] === 'error'), true);
  eq('… "Your 2 MB … is full"', statusFull.at(-1)?.[1]?.startsWith('Your 2 MB on this sync server is full'), true);
  syncFull.stop();
  sb.delRow('blocks', 'huge');

  // ---------- deleting ----------
  const extra = await A.createRemoteNotebook('Temp');
  eq('two notebooks', (await A.listNotebooks()).length, 2);
  const statusGone: string[] = [];
  const goneStore = createMergeableStore();
  const syncGone = B.syncNotebook(extra.id, goneStore, opts({ onStatus: (s: string, d: string) => statusGone.push(`${s}: ${d}`) }));
  await until(() => statusGone.at(-1)?.startsWith('synced') ?? false);
  await A.deleteRemoteNotebook(extra.id);
  goneStore.setCell('t', 'r', 'c', 1);
  eq('a deleted notebook: its sync says so', await until(() => statusGone.at(-1) === 'error: This notebook isn’t on the sync server any more.'), true);
  syncGone.stop();
  syncA2.stop();
  await A.deleteAccount();
  eq('deleted account: the key is unknown', await errorOf(connect(url, key)), 'unknown-key: This sync key isn’t known on this server.');
  eq('deleted account: nothing stored', (await (await fetch(`${url}/v1/account`, { headers: { Authorization: `Bearer ${token}` } })).json()).code, 'unknown-key');
} catch (err) {
  fails++;
  console.log('✗ no exception', err);
} finally {
  for (const a of accounts) a.close();
  await server.close();
  rmSync(tmp, { recursive: true, force: true });
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
