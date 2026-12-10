// The sync server: an end-to-end encrypted blob store per sync key, plus the static web app.
//
// There are no users, names or passwords. A device holds a sync key (24 words); from it, it derives an auth token
// and an encryption key (src/lib/syncKey.ts). The server only ever sees the token's SHA-256 – the account id – and
// encrypted bytes. It can't read notes, notebook names or images, and it can't merge anything, so every notebook is
// a numbered list of encrypted segments: changes uploaded by devices, and now and then a snapshot that covers
// (replaces) all segments up to a number. Devices fetch what is new since their cursor and merge it locally.
//
// HTTP API (all under /v1; `Authorization: Bearer <auth token>`; errors are JSON `{ error }` in plain language):
//
//   POST   /v1/accounts                         make an account for this token (new ones are rate-limited per IP)
//   GET    /v1/account                          usage: { used, quota, notebooks }
//   DELETE /v1/account                          delete the account and everything in it
//   GET    /v1/live?known=<version>             long-poll: answers when the account changed (or after ~25 s)
//   GET    /v1/notebooks                        { notebooks: [{ id, name (base64, encrypted), head }] }
//   PUT    /v1/notebooks/<id>                   create or rename (body: encrypted name)
//   DELETE /v1/notebooks/<id>                   delete the notebook, its segments and images
//   POST   /v1/notebooks/<id>/segments          body: encrypted changes → { seq }
//   POST   /v1/notebooks/<id>/snapshots?covers=<seq>   body: encrypted full content → { seq }; deletes what it covers
//   GET    /v1/notebooks/<id>/segments?after=<cursor>  → { segments: [{ seq, kind, data }], cursor, head, more, … }
//   HEAD / GET / PUT /v1/notebooks/<id>/images/<64 hex>   encrypted image files
//
// Everything lives in one SQLite file (DATA_DIR/sync.db). See server/README.md and docs/deploy.md.
//
// What it keeps about a sync key: encrypted blobs, their sizes and counts (for the quota), random notebook ids, and
// one date – the day (UTC, no time) the key was last used, so old accounts can be cleaned up by hand. Nothing else:
// no names, no times. The new-key limit keeps a SHA-256 of the address (without a secret, so an IPv4 address can be
// found again by trying them all – parked, docs/hard-truths.md) and when, pruned after a day.

import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

/** Server settings from the environment (see server/README.md). */
export function configFromEnv(env = process.env) {
  const num = (name, fallback) => {
    const v = env[name];
    if (v === undefined || v === '') return fallback;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a number ≥ 0 (got "${v}")`);
    return n;
  };
  return {
    port: num('PORT', 8080),
    dataDir: resolve(env.DATA_DIR ?? './data'),
    webDir: resolve(env.WEB_DIR ?? './web'),
    quotaBytes: num('QUOTA_MB', 1024) * MB,
    newAccountsPerDay: num('NEW_ACCOUNTS_PER_DAY', 3),
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    maxSegmentBytes: num('MAX_SEGMENT_MB', 64) * MB,
  };
}

/** "1 GB", "1.5 GB", "500 MB", "98 KB" – how the quota reads in messages. */
export function sizeLabel(bytes) {
  if (bytes >= GB) return `${Math.round((bytes / GB) * 10) / 10} GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

const TOKEN = /^[A-Za-z0-9_-]{43}$/; // 32 bytes, base64url without padding
const NOTEBOOK_ID = /^[0-9a-f]{32}$/;
const IMAGE_ID = /^[0-9a-f]{64}$/;
const MAX_NAME_BYTES = 4096;
/** An image file: at most 50 MB (MAX_IMAGE_BYTES in the app) plus what encryption adds. */
const MAX_IMAGE_BYTES = 50 * MB + 1024;
/** How much one GET …/segments answers at most (at least one segment, however big). */
const PAGE_BYTES = 8 * MB;
/** How long a long-poll waits for a change before answering anyway. */
const LIVE_WAIT_MS = 25_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const sha256Hex = (s) => createHash('sha256').update(s).digest('hex');

/** A path for the error log: notebook ids and image names left out ("/v1/notebooks/<id>/images/<id>"). */
const withoutIds = (path) => path.replace(/[0-9a-f]{32,}/gi, '<id>');

/**
 * Brings a database made by an older server up to date (in one transaction; nothing to do for a new one):
 * - accounts get `last_seen`, filled with the day they were made (`created_at`), else `today`;
 * - `created_at` goes from accounts and notebooks – the day last seen is the only date the server keeps.
 */
function migrate(db, today) {
  const columns = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  const accounts = columns('accounts');
  const notebooks = columns('notebooks');
  if (accounts.includes('last_seen') && !accounts.includes('created_at') && !notebooks.includes('created_at')) return;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!accounts.includes('last_seen')) {
      db.exec("ALTER TABLE accounts ADD COLUMN last_seen TEXT NOT NULL DEFAULT ''");
      if (accounts.includes('created_at')) {
        db.exec(
          "UPDATE accounts SET last_seen = COALESCE(strftime('%Y-%m-%d', created_at / 1000, 'unixepoch'), '') WHERE typeof(created_at) = 'integer' AND created_at > 0",
        );
      }
      db.prepare("UPDATE accounts SET last_seen = ? WHERE last_seen = ''").run(today);
    }
    if (accounts.includes('created_at')) db.exec('ALTER TABLE accounts DROP COLUMN created_at');
    if (notebooks.includes('created_at')) db.exec('ALTER TABLE notebooks DROP COLUMN created_at');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

class Refusal extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

// Every /v1 answer says it comes from this server (the app believes nothing else – e.g. a proxy's error page) and
// may be read by any origin (the desktop app, a dev server): the token travels in a header, never in a cookie, so a
// foreign page has nothing to borrow.
const API_HEADERS = {
  'X-Notit-Sync': '1',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, PUT, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Expose-Headers': 'X-Notit-Sync',
  'Access-Control-Max-Age': '600',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
};

/**
 * Creates the server (not listening yet). `config` as configFromEnv() returns it; `now` for tests of the rate limit.
 * Returns { server, listen(port) → Promise<port>, close() }.
 */
export function createSyncServer(config, { now = () => Date.now(), log = console } = {}) {
  const { dataDir, webDir, quotaBytes, newAccountsPerDay, trustProxy, maxSegmentBytes } = config;
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, 'sync.db'));
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,               -- SHA-256 (hex) of the auth token
      last_seen TEXT NOT NULL,           -- the day (UTC, YYYY-MM-DD) the key was last used; no time
      version INTEGER NOT NULL DEFAULT 0, -- goes up on every change (long-poll)
      list_version INTEGER NOT NULL DEFAULT 0 -- goes up when a notebook is added, renamed or deleted
    );
    CREATE TABLE IF NOT EXISTS notebooks (
      account TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      id TEXT NOT NULL,
      name BLOB NOT NULL,                -- encrypted
      head INTEGER NOT NULL DEFAULT 0,   -- the last segment number given out
      PRIMARY KEY (account, id)
    );
    CREATE TABLE IF NOT EXISTS segments (
      account TEXT NOT NULL,
      notebook TEXT NOT NULL,
      seq INTEGER NOT NULL,
      kind TEXT NOT NULL,                -- 'changes' | 'snapshot'
      covers INTEGER NOT NULL,           -- snapshot: every segment up to this number is in it; changes: = seq
      size INTEGER NOT NULL,
      data BLOB NOT NULL,                -- encrypted
      PRIMARY KEY (account, notebook, seq),
      FOREIGN KEY (account, notebook) REFERENCES notebooks(account, id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS images (
      account TEXT NOT NULL,
      notebook TEXT NOT NULL,
      id TEXT NOT NULL,                  -- HMAC of the image's name under a key only devices know
      size INTEGER NOT NULL,
      data BLOB NOT NULL,                -- encrypted
      PRIMARY KEY (account, notebook, id),
      FOREIGN KEY (account, notebook) REFERENCES notebooks(account, id) ON DELETE CASCADE
    );
    -- The new-key limit: SHA-256 of the address and when; pruned after a day.
    CREATE TABLE IF NOT EXISTS new_accounts (ip TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS new_accounts_ip ON new_accounts (ip, at);
  `);

  /** The day of `ms` in UTC: "2026-12-10". The only date kept about a sync key. */
  const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  migrate(db, dayOf(now()));

  const q = (sql) => db.prepare(sql);
  const stmt = {
    account: q('SELECT id, last_seen, version, list_version FROM accounts WHERE id = ?'),
    addAccount: q('INSERT INTO accounts (id, last_seen) VALUES (?, ?)'),
    seen: q('UPDATE accounts SET last_seen = ? WHERE id = ?'),
    bump: q('UPDATE accounts SET version = version + 1 WHERE id = ?'),
    bumpList: q('UPDATE accounts SET list_version = list_version + 1 WHERE id = ?'),
    delAccount: q('DELETE FROM accounts WHERE id = ?'),
    recentNew: q('SELECT COUNT(*) AS n FROM new_accounts WHERE ip = ? AND at > ?'),
    addNew: q('INSERT INTO new_accounts (ip, at) VALUES (?, ?)'),
    pruneNew: q('DELETE FROM new_accounts WHERE at <= ?'),
    usedSegments: q('SELECT COALESCE(SUM(size), 0) AS n FROM segments WHERE account = ?'),
    usedImages: q('SELECT COALESCE(SUM(size), 0) AS n FROM images WHERE account = ?'),
    countNotebooks: q('SELECT COUNT(*) AS n FROM notebooks WHERE account = ?'),
    notebooks: q('SELECT id, name, head FROM notebooks WHERE account = ? ORDER BY rowid'), // in the order made
    notebook: q('SELECT id, head FROM notebooks WHERE account = ? AND id = ?'),
    addNotebook: q('INSERT INTO notebooks (account, id, name) VALUES (?, ?, ?)'),
    renameNotebook: q('UPDATE notebooks SET name = ? WHERE account = ? AND id = ?'),
    delNotebook: q('DELETE FROM notebooks WHERE account = ? AND id = ?'),
    setHead: q('UPDATE notebooks SET head = ? WHERE account = ? AND id = ?'),
    addSegment: q('INSERT INTO segments (account, notebook, seq, kind, covers, size, data) VALUES (?, ?, ?, ?, ?, ?, ?)'),
    lastSnapshot: q(
      "SELECT seq, covers, size, data FROM segments WHERE account = ? AND notebook = ? AND kind = 'snapshot' ORDER BY seq DESC LIMIT 1",
    ),
    changesAfter: q(
      "SELECT seq, size, data FROM segments WHERE account = ? AND notebook = ? AND kind = 'changes' AND seq > ? ORDER BY seq",
    ),
    pendingAfter: q(
      "SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM segments WHERE account = ? AND notebook = ? AND kind = 'changes' AND seq > ?",
    ),
    coveredSize: q('SELECT COALESCE(SUM(size), 0) AS n FROM segments WHERE account = ? AND notebook = ? AND seq <= ?'),
    delCovered: q('DELETE FROM segments WHERE account = ? AND notebook = ? AND seq <= ?'),
    delOldSnapshots: q("DELETE FROM segments WHERE account = ? AND notebook = ? AND kind = 'snapshot' AND seq < ?"),
    image: q('SELECT size FROM images WHERE account = ? AND notebook = ? AND id = ?'),
    imageData: q('SELECT data FROM images WHERE account = ? AND notebook = ? AND id = ?'),
    addImage: q('INSERT INTO images (account, notebook, id, size, data) VALUES (?, ?, ?, ?, ?)'),
  };

  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = fn();
      db.exec('COMMIT');
      return r;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  };

  // The new-key limit's entries are pruned after a day – at start, hourly, and before each new key.
  const pruneNewAccounts = () => stmt.pruneNew.run(now() - DAY_MS);
  pruneNewAccounts();
  const pruneTimer = setInterval(pruneNewAccounts, 60 * 60 * 1000);
  pruneTimer.unref?.();

  const used = (account) => Number(stmt.usedSegments.get(account).n) + Number(stmt.usedImages.get(account).n);
  const full = () =>
    new Refusal(507, `Your ${sizeLabel(quotaBytes)} on this sync server is full. Delete notebooks or images you no longer need.`, {
      code: 'full',
    });
  /** Refuses when adding `bytes` (after freeing `freed`) would go over the quota. */
  const checkQuota = (account, bytes, freed = 0) => {
    if (used(account) - freed + bytes > quotaBytes) throw full();
  };

  // ---------- long-poll ----------

  /** account id → resolve functions of waiting long-polls. */
  const waiting = new Map();
  const wake = (account) => {
    const set = waiting.get(account);
    if (!set) return;
    waiting.delete(account);
    for (const done of set) done();
  };
  /** Marks a change of the account (inside the caller's transaction) and wakes its long-polls afterwards. */
  const changed = (account) => {
    stmt.bump.run(account);
    queueMicrotask(() => wake(account));
  };

  // ---------- requests ----------

  const clientIp = (req) => {
    if (trustProxy) {
      // The proxy in front (Caddy) appends the address it saw: the last entry is the one to trust.
      const fwd = String(req.headers['x-forwarded-for'] ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (fwd.length) return fwd[fwd.length - 1];
    }
    return req.socket.remoteAddress ?? '';
  };

  const tokenOf = (req) => {
    const m = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '');
    if (!m || !TOKEN.test(m[1])) throw new Refusal(401, 'This sync key isn’t known on this server.', { code: 'unknown-key' });
    return m[1];
  };
  /** Notes the day the account was used – written at most once a day. */
  const touch = (row) => {
    const today = dayOf(now());
    if (row.last_seen !== today) stmt.seen.run(today, row.id);
  };
  /** The account of the request's token; refuses unknown ones. */
  const accountOf = (req) => {
    const id = sha256Hex(tokenOf(req));
    const row = stmt.account.get(id);
    if (!row) throw new Refusal(401, 'This sync key isn’t known on this server.', { code: 'unknown-key' });
    touch(row);
    return row;
  };

  const readBody = (req, max) =>
    new Promise((done, fail) => {
      const tooBig = () =>
        new Refusal(413, `That is too big for this sync server (at most ${sizeLabel(max)} at once).`, { code: 'too-big' });
      if (Number(req.headers['content-length'] ?? 0) > max) return fail(tooBig());
      const parts = [];
      let size = 0;
      let over = false;
      req.on('data', (chunk) => {
        if (over) return;
        size += chunk.length;
        if (size > max) {
          over = true;
          return fail(tooBig());
        }
        parts.push(chunk);
      });
      req.on('end', () => !over && done(Buffer.concat(parts)));
      req.on('error', fail);
    });

  const send = (res, status, body, extra = {}) => {
    if (res.headersSent) return;
    if (body === undefined) {
      res.writeHead(status, { ...API_HEADERS, ...extra });
      return res.end();
    }
    if (Buffer.isBuffer(body)) {
      res.writeHead(status, { ...API_HEADERS, 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, ...extra });
      return res.end(body);
    }
    const text = JSON.stringify(body);
    res.writeHead(status, { ...API_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...extra });
    res.end(text);
  };

  const notebookOf = (account, id) => {
    if (!NOTEBOOK_ID.test(id)) throw new Refusal(404, 'Not found');
    const nb = stmt.notebook.get(account, id);
    if (!nb) throw new Refusal(404, 'This notebook isn’t on the sync server any more.', { code: 'gone' });
    return nb;
  };

  /** Segments after `after` for one notebook (see "fetching" in server/README.md). */
  function segmentsAfter(account, notebook, after) {
    const nb = notebookOf(account, notebook);
    const snap = stmt.lastSnapshot.get(account, notebook);
    const covers = snap ? Number(snap.covers) : 0;
    const out = [];
    let bytes = 0;
    let cursor = after;
    let more = false;
    // Behind the latest snapshot: what it covers may be gone, so the snapshot comes first. Its cursor is what it
    // covers, not its own number: changes uploaded while it was being made (between the two) still follow.
    let from = after;
    if (snap && after < covers) {
      out.push({ seq: Number(snap.seq), kind: 'snapshot', data: Buffer.from(snap.data).toString('base64') });
      bytes += Number(snap.size);
      cursor = covers;
      from = covers;
    }
    for (const row of stmt.changesAfter.iterate(account, notebook, from)) {
      if (out.length && bytes + Number(row.size) > PAGE_BYTES) {
        more = true;
        break;
      }
      out.push({ seq: Number(row.seq), kind: 'changes', data: Buffer.from(row.data).toString('base64') });
      bytes += Number(row.size);
      cursor = Number(row.seq);
    }
    // Everything up to the head has been handed out (or is covered by the snapshot): the rest is snapshot rows.
    if (!more) cursor = Math.max(cursor, Number(nb.head));
    const pending = stmt.pendingAfter.get(account, notebook, covers);
    return {
      segments: out,
      cursor,
      head: Number(nb.head),
      more,
      // For the devices' decision when to compact: change segments not covered by a snapshot yet.
      uncovered: { count: Number(pending.n), bytes: Number(pending.bytes) },
      snapshotBytes: snap ? Number(snap.size) : 0,
    };
  }

  async function api(req, res, url) {
    const path = url.pathname.slice('/v1'.length).split('/').filter(Boolean);
    const method = req.method;
    if (method === 'OPTIONS') return send(res, 204);

    // GET /v1 (no key needed): the app checks the server is there – and takes new keys – before it shows new words.
    if (path.length === 0 && method === 'GET') return send(res, 200, { notit: 1, newKeys: newAccountsPerDay > 0 });

    // POST /accounts
    if (path.length === 1 && path[0] === 'accounts' && method === 'POST') {
      const id = sha256Hex(tokenOf(req));
      req.resume();
      const known = stmt.account.get(id);
      if (known) {
        touch(known);
        return send(res, 200, { created: false });
      }
      if (newAccountsPerDay < 1) {
        throw new Refusal(403, 'This sync server doesn’t take new sync keys.', { code: 'closed' });
      }
      const ip = sha256Hex(`ip:${clientIp(req)}`);
      const t = now();
      const created = tx(() => {
        stmt.pruneNew.run(t - DAY_MS);
        if (Number(stmt.recentNew.get(ip, t - DAY_MS).n) >= newAccountsPerDay) return false;
        stmt.addNew.run(ip, t);
        stmt.addAccount.run(id, dayOf(t));
        return true;
      });
      if (!created) {
        throw new Refusal(429, 'Too many new sync keys were made from this network today. Try again tomorrow.', {
          code: 'rate-limited',
        });
      }
      return send(res, 201, { created: true });
    }

    const account = accountOf(req);
    const me = account.id;

    if (path.length === 1 && path[0] === 'account') {
      if (method === 'GET') {
        return send(res, 200, { used: used(me), quota: quotaBytes, notebooks: Number(stmt.countNotebooks.get(me).n) });
      }
      if (method === 'DELETE') {
        tx(() => stmt.delAccount.run(me)); // notebooks, segments and images go with it (ON DELETE CASCADE)
        wake(me);
        return send(res, 204);
      }
    }

    if (path.length === 1 && path[0] === 'live' && method === 'GET') {
      const known = url.searchParams.get('known');
      const answer = () => {
        const row = stmt.account.get(me);
        if (!row) return send(res, 401, { error: 'This sync key isn’t known on this server.', code: 'unknown-key' });
        send(res, 200, { version: Number(row.version), listVersion: Number(row.list_version), notebooks: stmt.notebooks.all(me).map((n) => ({ id: n.id, head: Number(n.head) })) });
      };
      if (known === null || Number(known) !== Number(account.version)) return answer();
      let timer;
      const done = () => {
        clearTimeout(timer);
        waiting.get(me)?.delete(done);
        answer();
      };
      timer = setTimeout(done, LIVE_WAIT_MS);
      if (!waiting.has(me)) waiting.set(me, new Set());
      waiting.get(me).add(done);
      res.on('close', () => {
        clearTimeout(timer);
        waiting.get(me)?.delete(done);
      });
      return;
    }

    if (path[0] !== 'notebooks') throw new Refusal(404, 'Not found');

    if (path.length === 1 && method === 'GET') {
      return send(res, 200, {
        notebooks: stmt.notebooks.all(me).map((n) => ({
          id: n.id,
          name: Buffer.from(n.name).toString('base64'),
          head: Number(n.head),
        })),
      });
    }

    const id = path[1] ?? '';
    if (!NOTEBOOK_ID.test(id)) throw new Refusal(404, 'Not found');

    if (path.length === 2) {
      if (method === 'PUT') {
        const name = await readBody(req, MAX_NAME_BYTES);
        const existed = tx(() => {
          const had = !!stmt.notebook.get(me, id);
          if (had) stmt.renameNotebook.run(name, me, id);
          else stmt.addNotebook.run(me, id, name);
          stmt.bumpList.run(me);
          changed(me);
          return had;
        });
        return send(res, existed ? 200 : 201, { id });
      }
      if (method === 'DELETE') {
        tx(() => {
          notebookOf(me, id);
          stmt.delNotebook.run(me, id);
          stmt.bumpList.run(me);
          changed(me);
        });
        return send(res, 204);
      }
    }

    if (path.length === 3 && path[2] === 'segments') {
      if (method === 'GET') {
        const after = Number(url.searchParams.get('after') ?? 0);
        if (!Number.isSafeInteger(after) || after < 0) throw new Refusal(400, 'Bad request');
        return send(res, 200, segmentsAfter(me, id, after));
      }
      if (method === 'POST') {
        const data = await readBody(req, maxSegmentBytes);
        if (!data.length) throw new Refusal(400, 'Bad request');
        const seq = tx(() => {
          const nb = notebookOf(me, id);
          checkQuota(me, data.length);
          const next = Number(nb.head) + 1;
          stmt.addSegment.run(me, id, next, 'changes', next, data.length, data);
          stmt.setHead.run(next, me, id);
          changed(me);
          return next;
        });
        return send(res, 201, { seq });
      }
    }

    if (path.length === 3 && path[2] === 'snapshots' && method === 'POST') {
      const covers = Number(url.searchParams.get('covers'));
      if (!Number.isSafeInteger(covers) || covers < 1) throw new Refusal(400, 'Bad request');
      const data = await readBody(req, maxSegmentBytes);
      if (!data.length) throw new Refusal(400, 'Bad request');
      const seq = tx(() => {
        const nb = notebookOf(me, id);
        // A snapshot covers only what has been given out – and never less than one already stored: an older one
        // must not take the place of a newer one (another device compacted in the meantime).
        if (covers > Number(nb.head)) throw new Refusal(409, 'This snapshot is ahead of the notebook.', { code: 'conflict' });
        const last = stmt.lastSnapshot.get(me, id);
        if (last && covers <= Number(last.covers)) {
          throw new Refusal(409, 'A newer snapshot is already stored.', { code: 'conflict' });
        }
        // Only now are covered segments deleted, in the same transaction as the snapshot is stored: a device that is
        // behind always finds either them or the snapshot that holds them.
        const oldSnapshot = last && Number(last.seq) > covers ? Number(last.size) : 0; // else counted among the covered
        checkQuota(me, data.length, Number(stmt.coveredSize.get(me, id, covers).n) + oldSnapshot);
        const next = Number(nb.head) + 1;
        stmt.delCovered.run(me, id, covers);
        stmt.addSegment.run(me, id, next, 'snapshot', covers, data.length, data);
        stmt.delOldSnapshots.run(me, id, next);
        stmt.setHead.run(next, me, id);
        changed(me);
        return next;
      });
      return send(res, 201, { seq });
    }

    if (path.length === 4 && path[2] === 'images') {
      const image = path[3];
      if (!IMAGE_ID.test(image)) throw new Refusal(400, 'Not an image name');
      notebookOf(me, id);
      if (method === 'HEAD' || method === 'GET') {
        const row = method === 'GET' ? stmt.imageData.get(me, id, image) : stmt.image.get(me, id, image);
        if (!row) throw new Refusal(404, 'Not found');
        if (method === 'HEAD') return send(res, 200, undefined, { 'Content-Length': String(row.size) });
        return send(res, 200, Buffer.from(row.data));
      }
      if (method === 'PUT') {
        if (stmt.image.get(me, id, image)) {
          req.resume();
          return send(res, 200, { stored: false }); // same name, same file: never replaced
        }
        const data = await readBody(req, MAX_IMAGE_BYTES);
        if (!data.length) throw new Refusal(400, 'Bad request');
        tx(() => {
          notebookOf(me, id);
          if (stmt.image.get(me, id, image)) return;
          checkQuota(me, data.length);
          stmt.addImage.run(me, id, image, data.length, data);
        });
        return send(res, 201, { stored: true });
      }
    }

    throw new Refusal(404, 'Not found');
  }

  // ---------- static web app ----------

  function sendFile(res, path, immutable) {
    const stream = createReadStream(path);
    stream.on('error', (err) => {
      log.warn(`Could not read ${path}: ${err.code ?? err.message}`);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Could not read file');
      } else res.destroy();
    });
    stream.once('open', () => {
      res.writeHead(200, {
        'Content-Type': STATIC_TYPES[extname(path)] ?? 'application/octet-stream',
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      stream.pipe(res);
    });
    res.on('close', () => stream.destroy());
  }

  const plain = (res, status, text) => {
    res.writeHead(status, { 'Content-Type': 'text/plain' });
    res.end(text);
  };

  function web(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      return res.end();
    }
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return plain(res, 400, 'Bad request'); // malformed %-escape, e.g. GET /%
    }
    const rel = normalize(pathname).replace(/^([/\\])+/, '');
    const file = resolve(webDir, rel);
    if (file.startsWith(webDir) && existsSync(file) && statSync(file).isFile()) {
      return sendFile(res, file, rel.startsWith('_expo/static/'));
    }
    // Single-page app: every other route renders index.html.
    const index = join(webDir, 'index.html');
    if (existsSync(index)) return sendFile(res, index, false);
    plain(res, 404, 'Web app not built. Run: npx expo export --platform web');
  }

  // No single request may take the server (and everyone's sync) down.
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/healthz') return plain(res, 200, 'ok');
    if (url.pathname === '/v1' || url.pathname.startsWith('/v1/')) {
      api(req, res, url).catch((err) => {
        if (err instanceof Refusal) {
          if (err.status === 413) res.setHeader('Connection', 'close'); // what is still coming isn't read
          return send(res, err.status, req.method === 'HEAD' ? undefined : { error: err.message, ...err.extra });
        }
        log.error(`Request ${req.method} ${withoutIds(url.pathname)} failed:`, err);
        send(res, 500, { error: 'Something went wrong on the sync server. Try again later.' });
      });
      return;
    }
    try {
      web(req, res, url);
    } catch (err) {
      log.error(`Request ${req.method} ${withoutIds(url.pathname)} failed:`, err);
      if (!res.headersSent) plain(res, 500, 'Internal error');
      else res.destroy();
    }
  });

  return {
    server,
    listen: (port) => new Promise((done) => server.listen(port, () => done(server.address().port))),
    async close() {
      clearInterval(pruneTimer);
      for (const account of [...waiting.keys()]) wake(account);
      server.closeAllConnections?.();
      await new Promise((done) => server.close(() => done()));
      db.close();
    },
  };
}
