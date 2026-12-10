// Checks for the sync server (server/app.mjs): accounts and their rate limit, auth, the quota, segments and
// snapshots (compaction never loses what a device behind still needs), images, the long-poll, deleting.
//
//   node server/test.mjs        (or: npm run test:server)
//
// No packages needed. Never uses port 8081 (the Expo dev server).

import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { configFromEnv, createSyncServer, sizeLabel } from './app.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'notit-server-test-'));
const WEB_DIR = join(tmp, 'web');
mkdirSync(WEB_DIR, { recursive: true });
writeFileSync(join(WEB_DIR, 'index.html'), '<!doctype html><title>test</title>');

let failed = 0;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail ? ` – ${detail}` : ''}`);
  if (!ok) failed++;
};
const quiet = { warn() {}, error() {} };

const freePort = () =>
  new Promise((done, fail) => {
    const s = createServer();
    s.on('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => (port === 8081 ? freePort().then(done, fail) : done(port)));
    });
  });

/** A server in this process with its own data folder; `over` changes the config, `now` the clock. */
async function start(over = {}, opts = {}, dataDir = mkdtempSync(join(tmp, 'data-'))) {
  const config = { ...configFromEnv({ DATA_DIR: dataDir, WEB_DIR }), ...over };
  const sync = createSyncServer(config, { log: quiet, ...opts });
  const port = await sync.listen(await freePort());
  return { ...sync, port, dataDir };
}

/** Any request: { status, headers, body (Buffer), json }. A raw path (may be malformed). */
const http = (port, method, path, { token, headers = {}, body = null } = {}) =>
  new Promise((done) => {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    const req = request({ host: '127.0.0.1', port, path, method, headers: h }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => {
        const buf = Buffer.concat(parts);
        let json;
        try {
          json = JSON.parse(buf.toString('utf8'));
        } catch {}
        done({ status: res.statusCode, headers: res.headers, body: buf, json });
      });
    });
    req.on('error', (e) => done({ status: `error ${e.code ?? e.message}`, headers: {}, body: Buffer.alloc(0) }));
    req.end(body ?? undefined);
  });

const token = () => randomBytes(32).toString('base64url');
const nbId = () => randomBytes(16).toString('hex');
const imgId = () => randomBytes(32).toString('hex');

const s = await start({ quotaBytes: 100_000, maxSegmentBytes: 50_000, newAccountsPerDay: 3 });
const { port } = s;
try {
  // ---------- basics ----------
  check((await http(port, 'GET', '/healthz')).status === 200, '/healthz answers 200');
  check((await http(port, 'GET', '/')).status === 200, 'GET / serves the web app');
  check((await http(port, 'GET', '/some/route')).body.toString().includes('<title>test'), 'other routes get index.html');
  check((await http(port, 'GET', '/%')).status === 400, 'GET /% answers 400');
  check((await http(port, 'GET', '/%E0%A4%A')).status === 400, 'a broken UTF-8 escape answers 400');
  const pre = await http(port, 'OPTIONS', '/v1/notebooks', { headers: { Origin: 'http://localhost:8081' } });
  check(
    pre.status === 204 && pre.headers['access-control-allow-origin'] === '*' && /Authorization/.test(pre.headers['access-control-allow-headers']),
    'CORS preflight: any origin, Authorization allowed',
  );
  check(pre.headers['x-notit-sync'] === '1', 'API answers carry X-Notit-Sync');

  // ---------- accounts ----------
  const a = token();
  const hello = await http(port, 'GET', '/v1');
  check(hello.status === 200 && hello.json?.newKeys === true && hello.headers['x-notit-sync'] === '1', 'GET /v1 without a token: the server is there and takes new keys');
  check((await http(port, 'POST', '/v1/accounts')).status === 401, 'POST /accounts without a token: 401');
  check((await http(port, 'POST', '/v1/accounts', { token: 'short' })).status === 401, 'a malformed token: 401');
  const made = await http(port, 'POST', '/v1/accounts', { token: a });
  check(made.status === 201 && made.json?.created === true, 'POST /accounts makes an account (201)');
  const again = await http(port, 'POST', '/v1/accounts', { token: a });
  check(again.status === 200 && again.json?.created === false, 'the same token again: 200, nothing new');
  check((await http(port, 'POST', '/v1/accounts', { token: token() })).status === 201, 'a second new key');
  check((await http(port, 'POST', '/v1/accounts', { token: token() })).status === 201, 'a third new key');
  const limited = await http(port, 'POST', '/v1/accounts', { token: token() });
  check(
    limited.status === 429 && limited.json?.code === 'rate-limited' && /Try again tomorrow/.test(limited.json?.error ?? ''),
    'the fourth new key from one IP in a day: 429 in plain words',
    JSON.stringify(limited.json),
  );
  const spoof = await http(port, 'POST', '/v1/accounts', { token: token(), headers: { 'X-Forwarded-For': '203.0.113.9' } });
  check(spoof.status === 429, 'X-Forwarded-For is ignored without TRUST_PROXY');
  check((await http(port, 'POST', '/v1/accounts', { token: a })).status === 200, 'a known key still "creates" fine while limited');

  // ---------- auth ----------
  const unknown = await http(port, 'GET', '/v1/account', { token: token() });
  check(unknown.status === 401 && unknown.json?.code === 'unknown-key' && /isn’t known/.test(unknown.json?.error), 'an unknown key: 401 in plain words');
  check((await http(port, 'GET', '/v1/notebooks')).status === 401, 'no token: 401');
  check((await http(port, 'GET', '/v1/notebooks', { headers: { Authorization: `Basic ${a}` } })).status === 401, 'not a Bearer token: 401');
  const usage0 = await http(port, 'GET', '/v1/account', { token: a });
  check(usage0.status === 200 && usage0.json.used === 0 && usage0.json.quota === 100_000 && usage0.json.notebooks === 0, 'usage: empty account', JSON.stringify(usage0.json));

  // ---------- notebooks ----------
  const nb = nbId();
  const put = await http(port, 'PUT', `/v1/notebooks/${nb}`, { token: a, body: Buffer.from('sealed-name-1') });
  check(put.status === 201, 'PUT /notebooks/<id> creates it');
  check((await http(port, 'PUT', `/v1/notebooks/${nb}`, { token: a, body: Buffer.from('sealed-name-2') })).status === 200, 'PUT again renames it');
  const list = await http(port, 'GET', '/v1/notebooks', { token: a });
  check(
    list.json?.notebooks?.length === 1 && Buffer.from(list.json.notebooks[0].name, 'base64').toString() === 'sealed-name-2' && list.json.notebooks[0].head === 0,
    'GET /notebooks lists it with its (encrypted) name and head 0',
  );
  check((await http(port, 'PUT', '/v1/notebooks/NOT-HEX', { token: a, body: Buffer.from('x') })).status === 404, 'a malformed notebook id: 404');
  check((await http(port, 'PUT', `/v1/notebooks/${nbId()}`, { token: a, body: Buffer.alloc(5000) })).status === 413, 'a name over 4 KB: 413');
  const b = token();
  const other = await start(); // another server, so the rate limit above doesn't matter
  await http(other.port, 'POST', '/v1/accounts', { token: b });
  check((await http(port, 'GET', `/v1/notebooks/${nb}/segments`, { token: b })).status === 401, "another server's key: 401 here");
  await other.close();
  const b2 = token();
  const s2 = await start();
  await http(s2.port, 'POST', '/v1/accounts', { token: b2 });
  await http(s2.port, 'POST', '/v1/accounts', { token: a });
  check((await http(s2.port, 'GET', `/v1/notebooks/${nb}/segments`, { token: b2 })).json?.code === 'gone', "another account can't see the notebook");
  await s2.close();

  // ---------- segments ----------
  const seg = (n) => http(port, 'POST', `/v1/notebooks/${nb}/segments`, { token: a, body: Buffer.alloc(n, 7) });
  const fetchAfter = async (after) => (await http(port, 'GET', `/v1/notebooks/${nb}/segments?after=${after}`, { token: a })).json;
  const r1 = await seg(1000);
  const r2 = await seg(1000);
  const r3 = await seg(1000);
  check([r1, r2, r3].map((r) => `${r.status}:${r.json?.seq}`).join(' ') === '201:1 201:2 201:3', 'segments get numbers 1, 2, 3');
  let f = await fetchAfter(0);
  check(f.segments.map((x) => `${x.kind}${x.seq}`).join(' ') === 'changes1 changes2 changes3' && f.cursor === 3 && f.head === 3 && !f.more, 'GET after=0: all three, cursor 3');
  check(Buffer.from(f.segments[0].data, 'base64').equals(Buffer.alloc(1000, 7)), 'segment bytes come back unchanged');
  f = await fetchAfter(2);
  check(f.segments.map((x) => x.seq).join() === '3' && f.cursor === 3, 'GET after=2: only 3');
  f = await fetchAfter(3);
  check(f.segments.length === 0 && f.cursor === 3 && f.uncovered.count === 3 && f.uncovered.bytes === 3000, 'GET after=3: nothing; 3 uncovered segments');
  check((await http(port, 'GET', `/v1/notebooks/${nb}/segments?after=-1`, { token: a })).status === 400, 'after=-1: 400');
  const gone = await http(port, 'POST', `/v1/notebooks/${nbId()}/segments`, { token: a, body: Buffer.from('x') });
  check(gone.status === 404 && gone.json?.code === 'gone', 'segments of an unknown notebook: 404 gone');
  check((await http(port, 'POST', `/v1/notebooks/${nb}/segments`, { token: a })).status === 400, 'an empty segment: 400');
  const big = await seg(60_000);
  check(big.status === 413 && big.json?.code === 'too-big', 'a segment over MAX_SEGMENT_MB: 413');

  // ---------- quota ----------
  check((await http(port, 'GET', '/v1/account', { token: a })).json.used === 3000, 'usage counts segments');
  await seg(45_000);
  await seg(45_000); // 93 000 of 100 000
  const over = await seg(10_000);
  check(over.status === 507 && over.json?.code === 'full' && over.json.error.startsWith('Your 98 KB on this sync server is full'), 'over the quota: 507 "Your … is full"', JSON.stringify(over.json));
  f = await fetchAfter(0);
  check(f.head === 5 && (await http(port, 'GET', '/v1/account', { token: a })).json.used === 93_000, 'a refused segment leaves nothing behind');
  check(sizeLabel(1024 ** 3) === '1 GB' && sizeLabel(1.5 * 1024 ** 3) === '1.5 GB' && sizeLabel(500 * 1024 ** 2) === '500 MB', 'quota labels: 1 GB, 1.5 GB, 500 MB');

  // ---------- snapshots (compaction) ----------
  const snap = (covers, n = 2000) => http(port, 'POST', `/v1/notebooks/${nb}/snapshots?covers=${covers}`, { token: a, body: Buffer.alloc(n, 9) });
  check((await snap(9)).status === 409, 'a snapshot ahead of the head: 409');
  check((await snap(0)).status === 400, 'covers=0: 400');
  // A snapshot made while full still goes through: it frees what it covers.
  const s4 = await snap(4);
  check(s4.status === 201 && s4.json.seq === 6, 'snapshot covering 1–4 while the quota is full: stored as 6');
  check((await http(port, 'GET', '/v1/account', { token: a })).json.used === 45_000 + 2000, 'what it covers is deleted (usage drops)');
  await seg(100); // 7
  f = await fetchAfter(0);
  check(
    f.segments.map((x) => `${x.kind}${x.seq}`).join(' ') === 'snapshot6 changes5 changes7' && f.cursor === 7,
    'a device behind (after=0) gets the snapshot, then the changes after what it covers (5 was uploaded before the snapshot)',
    JSON.stringify(f.segments.map((x) => `${x.kind}${x.seq}`)),
  );
  f = await fetchAfter(2);
  check(f.segments[0]?.kind === 'snapshot', 'a device at 2 (its next segments are gone) gets the snapshot');
  f = await fetchAfter(4);
  check(f.segments.map((x) => x.seq).join() === '5,7' && f.snapshotBytes === 2000 && f.uncovered.count === 2, 'a device at 4 gets 5 and 7 – not the snapshot');
  f = await fetchAfter(7);
  check(f.segments.length === 0 && f.cursor === 7, 'up to date: nothing');
  check((await snap(4)).status === 409, 'a snapshot covering no more than the stored one: 409 (never replaces a newer one)');
  check((await snap(3)).status === 409, 'an older snapshot: 409');
  const s8 = await snap(7, 1500);
  check(s8.status === 201 && s8.json.seq === 8, 'a newer snapshot (covers 7): stored as 8');
  f = await fetchAfter(0);
  check(f.segments.map((x) => `${x.kind}${x.seq}`).join(' ') === 'snapshot8' && f.cursor === 8, 'only the newest snapshot is left');
  check((await http(port, 'GET', '/v1/account', { token: a })).json.used === 1500, 'usage: just the snapshot');
  f = await fetchAfter(8);
  check(f.segments.length === 0 && f.cursor === 8 && f.uncovered.count === 0, 'at the snapshot: nothing, nothing uncovered');

  // Paging: at most ~8 MB per answer (a bigger server for this).
  const p = await start({ maxSegmentBytes: 5 * 1024 ** 2 });
  const pt = token();
  await http(p.port, 'POST', '/v1/accounts', { token: pt });
  const pnb = nbId();
  await http(p.port, 'PUT', `/v1/notebooks/${pnb}`, { token: pt, body: Buffer.from('n') });
  for (let i = 0; i < 3; i++) await http(p.port, 'POST', `/v1/notebooks/${pnb}/segments`, { token: pt, body: Buffer.alloc(3 * 1024 ** 2) });
  const page1 = (await http(p.port, 'GET', `/v1/notebooks/${pnb}/segments?after=0`, { token: pt })).json;
  const page2 = (await http(p.port, 'GET', `/v1/notebooks/${pnb}/segments?after=${page1.cursor}`, { token: pt })).json;
  check(page1.segments.length === 2 && page1.more && page1.cursor === 2 && page2.segments.length === 1 && !page2.more && page2.cursor === 3, 'big notebooks come in pages');
  await p.close();

  // ---------- images ----------
  const img = imgId();
  const imgPath = `/v1/notebooks/${nb}/images/${img}`;
  check((await http(port, 'HEAD', imgPath, { token: a })).status === 404, 'HEAD of a missing image: 404');
  check((await http(port, 'GET', imgPath, { token: a })).status === 404, 'GET of a missing image: 404');
  const ip = await http(port, 'PUT', imgPath, { token: a, body: Buffer.alloc(3000, 5) });
  check(ip.status === 201, 'PUT an image: 201');
  check((await http(port, 'PUT', imgPath, { token: a, body: Buffer.alloc(10, 1) })).status === 200, 'PUT the same name again: 200, never replaced');
  const head = await http(port, 'HEAD', imgPath, { token: a });
  check(head.status === 200 && head.headers['content-length'] === '3000', 'HEAD: 200 with its size');
  const got = await http(port, 'GET', imgPath, { token: a });
  check(got.status === 200 && got.body.equals(Buffer.alloc(3000, 5)) && got.headers['content-type'] === 'application/octet-stream', 'GET: the same bytes, as plain bytes');
  check((await http(port, 'GET', `/v1/notebooks/${nb}/images/x.png`, { token: a })).status === 400, 'a malformed image name: 400');
  check((await http(port, 'GET', imgPath, { token: token() })).status === 401, 'images need the key');
  check((await http(port, 'GET', '/v1/account', { token: a })).json.used === 4500, 'usage counts images');
  const tooMuch = await http(port, 'PUT', `/v1/notebooks/${nb}/images/${imgId()}`, { token: a, body: Buffer.alloc(99_000) });
  check(tooMuch.status === 507 && tooMuch.json?.code === 'full', 'an image over the quota: 507');

  // ---------- long-poll ----------
  const live0 = (await http(port, 'GET', '/v1/live', { token: a })).json;
  check(typeof live0.version === 'number' && live0.notebooks.find((n) => n.id === nb)?.head === 8, 'GET /live without known: answers at once with the heads');
  const started = Date.now();
  const waiting = http(port, 'GET', `/v1/live?known=${live0.version}`, { token: a });
  await new Promise((r) => setTimeout(r, 150));
  await seg(10);
  const live1 = (await waiting).json;
  check(live1.version > live0.version && live1.notebooks.find((n) => n.id === nb)?.head === 9 && Date.now() - started < 2000, 'GET /live?known=<version> answers as soon as a segment arrives');
  check(live1.listVersion === live0.listVersion, '… and a new segment is not a change of the list');
  const stale = await http(port, 'GET', `/v1/live?known=${live0.version}`, { token: a });
  check(stale.json?.version === live1.version, 'an old version: answered at once');

  // ---------- deleting ----------
  const nb2 = nbId();
  await http(port, 'PUT', `/v1/notebooks/${nb2}`, { token: a, body: Buffer.from('n2') });
  await http(port, 'POST', `/v1/notebooks/${nb2}/segments`, { token: a, body: Buffer.alloc(500) });
  const before = (await http(port, 'GET', '/v1/account', { token: a })).json.used;
  check((await http(port, 'DELETE', `/v1/notebooks/${nb2}`, { token: a })).status === 204, 'DELETE a notebook: 204');
  const afterDel = (await http(port, 'GET', '/v1/account', { token: a })).json;
  check(afterDel.used === before - 500 && afterDel.notebooks === 1, 'its segments are gone from the usage');
  check((await http(port, 'GET', `/v1/notebooks/${nb2}/segments`, { token: a })).json?.code === 'gone', 'a deleted notebook is gone');
  check((await http(port, 'GET', '/v1/live', { token: a })).json.listVersion > live1.listVersion, 'adding and deleting notebooks changes the list version');

  const del = await http(port, 'DELETE', '/v1/account', { token: a });
  check(del.status === 204, 'DELETE /account: 204');
  check((await http(port, 'GET', '/v1/account', { token: a })).status === 401, 'afterwards the key is unknown');
  check((await http(port, 'GET', imgPath, { token: a })).status === 401, '… for images too');
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(s.dataDir, 'sync.db'), { readOnly: true });
  const id = createHash('sha256').update(a).digest('hex');
  const left = ['notebooks', 'segments', 'images'].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE account = ?`).get(id).n);
  db.close();
  check(left.join() === '0,0,0', 'nothing of the account is left in the database', left.join());
} catch (err) {
  check(false, 'no exception', err.stack);
} finally {
  await s.close();
}

// ---------- rate limit: per day, per IP behind a proxy, and closed servers ----------
{
  let t = Date.now();
  const r = await start({ newAccountsPerDay: 1, trustProxy: true }, { now: () => t });
  const from = (ip) => http(r.port, 'POST', '/v1/accounts', { token: token(), headers: { 'X-Forwarded-For': `198.51.100.1, ${ip}` } });
  check((await from('203.0.113.1')).status === 201, 'TRUST_PROXY: the first key from an IP');
  check((await from('203.0.113.1')).status === 429, 'TRUST_PROXY: the second from the same IP is refused');
  check((await from('203.0.113.2')).status === 201, 'TRUST_PROXY: another IP (last X-Forwarded-For entry) may');
  t += 24 * 60 * 60 * 1000 + 1;
  check((await from('203.0.113.1')).status === 201, 'a day later the first IP may again');
  await r.close();

  const c = await start({ newAccountsPerDay: 0 });
  const closed = await http(c.port, 'POST', '/v1/accounts', { token: token() });
  check((await http(c.port, 'GET', '/v1')).json?.newKeys === false, 'NEW_ACCOUNTS_PER_DAY=0: GET /v1 says no new keys');
  check(closed.status === 403 && closed.json?.code === 'closed' && /doesn’t take new sync keys/.test(closed.json.error), 'NEW_ACCOUNTS_PER_DAY=0: no new keys (403)');
  await c.close();
}


// ---------- the one date kept: the day each sync key was last used ----------
{
  const DAY = 24 * 60 * 60 * 1000;
  let t = Date.UTC(2026, 11, 10, 23, 30);
  const r = await start({}, { now: () => t });
  const db = new DatabaseSync(join(r.dataDir, 'sync.db'));
  // Every write of the day is logged by a trigger, to see that a day is written only once.
  db.exec("CREATE TABLE seen_log (day TEXT); CREATE TRIGGER seen_logged AFTER UPDATE OF last_seen ON accounts BEGIN INSERT INTO seen_log VALUES (new.last_seen); END;");
  const k = token();
  const id = createHash('sha256').update(k).digest('hex');
  const day = () => db.prepare('SELECT last_seen FROM accounts WHERE id = ?').get(id)?.last_seen;
  const writes = () => db.prepare('SELECT COUNT(*) AS n FROM seen_log').get().n;
  await http(r.port, 'POST', '/v1/accounts', { token: k });
  check(day() === '2026-12-10', 'last seen: the day the key was made (UTC, no time)', day());
  const cols = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name).join();
  check(cols('accounts') === 'id,last_seen,version,list_version', 'accounts keep no other date or time', cols('accounts'));
  const nb = nbId();
  await http(r.port, 'PUT', `/v1/notebooks/${nb}`, { token: k, body: Buffer.from('name') });
  check(cols('notebooks') === 'account,id,name,head', 'notebooks keep no date or time', cols('notebooks'));
  const listed = (await http(r.port, 'GET', '/v1/notebooks', { token: k })).json?.notebooks ?? [];
  check(listed.length === 1 && Object.keys(listed[0]).join() === 'id,name,head', 'GET /notebooks: no dates', JSON.stringify(listed));
  t += 20 * 60 * 1000; // 23:50, the same day
  await http(r.port, 'GET', '/v1/account', { token: k });
  await http(r.port, 'POST', '/v1/accounts', { token: k });
  check(day() === '2026-12-10' && writes() === 0, 'the same day: not written again', `${day()} ${writes()}`);
  t += 20 * 60 * 1000; // 00:10 the next day
  await http(r.port, 'GET', '/v1/notebooks', { token: k });
  await http(r.port, 'GET', '/v1/account', { token: k });
  check(day() === '2026-12-11' && writes() === 1, 'a later day: written once', `${day()} ${writes()}`);
  t += 3 * DAY;
  await http(r.port, 'POST', '/v1/accounts', { token: k });
  check(day() === '2026-12-14', 'POST /accounts with a known key counts as use', day());

  // The new-key limit: pruned after a day even when no new key is made.
  check(db.prepare('SELECT COUNT(*) AS n FROM new_accounts').get().n === 1, 'the new key is counted for the limit');
  db.close();
  await r.close();
  const again = await start({}, { now: () => t }, r.dataDir);
  const db2 = new DatabaseSync(join(r.dataDir, 'sync.db'));
  check(db2.prepare('SELECT COUNT(*) AS n FROM new_accounts').get().n === 0, 'entries older than a day are pruned at start');
  db2.close();
  await again.close();
}

// ---------- an old database: created_at becomes the day last seen, then goes ----------
{
  const dataDir = mkdtempSync(join(tmp, 'old-'));
  const old = new DatabaseSync(join(dataDir, 'sync.db'));
  old.exec(`
    CREATE TABLE accounts (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 0, list_version INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE notebooks (account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, id TEXT NOT NULL, name BLOB NOT NULL, head INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, PRIMARY KEY (account, id));
    CREATE TABLE segments (account TEXT NOT NULL, notebook TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, covers INTEGER NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (account, notebook, seq), FOREIGN KEY (account, notebook) REFERENCES notebooks(account, id) ON DELETE CASCADE);
    CREATE TABLE images (account TEXT NOT NULL, notebook TEXT NOT NULL, id TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (account, notebook, id), FOREIGN KEY (account, notebook) REFERENCES notebooks(account, id) ON DELETE CASCADE);
    CREATE TABLE new_accounts (ip TEXT NOT NULL, at INTEGER NOT NULL);
  `);
  const k = token();
  const id = createHash('sha256').update(k).digest('hex');
  const nb1 = nbId();
  const nb2 = nbId();
  old.prepare('INSERT INTO accounts (id, created_at) VALUES (?, ?)').run(id, Date.UTC(2026, 0, 2, 12));
  old.prepare('INSERT INTO accounts (id, created_at) VALUES (?, ?)').run('b'.repeat(64), 'unknown'); // unreadable
  old.prepare('INSERT INTO notebooks (account, id, name, created_at) VALUES (?, ?, ?, ?)').run(id, nb1, Buffer.from('one'), 2);
  old.prepare('INSERT INTO notebooks (account, id, name, created_at) VALUES (?, ?, ?, ?)').run(id, nb2, Buffer.from('two'), 1);
  old.prepare('INSERT INTO segments VALUES (?, ?, 1, ?, 1, 3, ?)').run(id, nb1, 'changes', Buffer.from('abc'));
  old.close();
  const t = Date.UTC(2026, 11, 10, 8);
  const r = await start({}, { now: () => t }, dataDir);
  const db = new DatabaseSync(join(dataDir, 'sync.db'));
  const cols = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name).join();
  check(cols('accounts') === 'id,version,list_version,last_seen' && cols('notebooks') === 'account,id,name,head', 'migration: created_at dropped, last_seen added', `${cols('accounts')} / ${cols('notebooks')}`);
  check(db.prepare('SELECT last_seen FROM accounts WHERE id = ?').get(id).last_seen === '2026-01-02', 'migration: created_at as a day', db.prepare('SELECT last_seen FROM accounts WHERE id = ?').get(id).last_seen);
  check(db.prepare('SELECT last_seen FROM accounts WHERE id = ?').get('b'.repeat(64)).last_seen === '2026-12-10', 'migration: without a readable created_at, today');
  db.close();
  const list = (await http(r.port, 'GET', '/v1/notebooks', { token: k })).json?.notebooks ?? [];
  check(list.map((n) => n.id).join() === [nb1, nb2].join(), 'migration: the notebooks are still there, in the order made', JSON.stringify(list));
  const seg = await http(r.port, 'GET', `/v1/notebooks/${nb1}/segments?after=0`, { token: k });
  check(seg.json?.segments?.length === 1, 'migration: their segments too');
  await r.close();
  const twice = await start({}, { now: () => t }, dataDir); // a second start finds nothing to do
  check((await http(twice.port, 'GET', '/v1/account', { token: k })).status === 200, 'migration: a second start still works');
  await twice.close();
}

// ---------- error logs: no ids ----------
{
  const logged = [];
  const r = await start({}, { log: { warn() {}, error: (...a) => logged.push(a.map(String).join(' ')) } });
  const k = token();
  await http(r.port, 'POST', '/v1/accounts', { token: k });
  const nb = nbId();
  await http(r.port, 'PUT', `/v1/notebooks/${nb}`, { token: k, body: Buffer.from('x') });
  // Break the database under the server: the next request fails and is logged.
  const db = new DatabaseSync(join(r.dataDir, 'sync.db'));
  db.exec('DROP TABLE images');
  db.close();
  const img = imgId();
  const res = await http(r.port, 'GET', `/v1/notebooks/${nb}/images/${img}`, { token: k });
  check(res.status === 500 && logged.length === 1, 'a failing request is logged', `${res.status} ${logged.length}`);
  const line = logged.join('\n');
  check(/GET \/v1\/notebooks\/<id>\/images\/<id> failed/.test(line) && !line.includes(nb) && !line.includes(img) && !line.includes(k), 'the log line has no notebook id, image name or token', line.slice(0, 200));
  await r.close();
}

// ---------- the real entry point: env and start ----------
{
  const port = await freePort();
  const dataDir = join(tmp, 'entry');
  const proc = spawn(process.execPath, [join(HERE, 'index.mjs')], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dataDir, WEB_DIR, QUOTA_MB: '2', NEW_ACCOUNTS_PER_DAY: '5' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 50 && (await http(port, 'GET', '/healthz')).status !== 200; i++) await new Promise((r) => setTimeout(r, 100));
  const t = token();
  await http(port, 'POST', '/v1/accounts', { token: t });
  const u = (await http(port, 'GET', '/v1/account', { token: t })).json;
  check(u?.quota === 2 * 1024 ** 2, 'index.mjs: QUOTA_MB from the environment', `${JSON.stringify(u)}\n${log}`);
  check(/2 MB per sync key · 5 new sync keys/.test(log), 'index.mjs: says how it is set up', log);
  proc.kill('SIGTERM');
  await new Promise((r) => proc.on('exit', r));
  let threw = '';
  try {
    configFromEnv({ QUOTA_MB: 'lots' });
  } catch (err) {
    threw = err.message;
  }
  check(/QUOTA_MB must be a number/.test(threw), 'a wrong setting stops the start with a clear message');
}

rmSync(tmp, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
