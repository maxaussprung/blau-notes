// Checks for the sync server: starts it on a free port with a temporary DATA_DIR and pokes at it.
//
//   node server/test.mjs        (or: npm run test:server)
//
// Needs server/node_modules (cd server && npm ci). Never uses port 8081 (the Expo dev server).

import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const SERVER = join(dirname(fileURLToPath(import.meta.url)), 'index.mjs');
const tmp = mkdtempSync(join(tmpdir(), 'blau-notes-server-test-'));
const DATA_DIR = join(tmp, 'data');
const WEB_DIR = join(tmp, 'web');
mkdirSync(WEB_DIR, { recursive: true });
writeFileSync(join(WEB_DIR, 'index.html'), '<!doctype html><title>test</title>');

let failed = 0;
const check = (ok, what, detail = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail ? ` – ${detail}` : ''}`);
  if (!ok) failed++;
};

const freePort = () =>
  new Promise((done, fail) => {
    const s = createServer();
    s.on('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => (port === 8081 ? freePort().then(done, fail) : done(port)));
    });
  });

const env = (extra = {}) => ({ ...process.env, DATA_DIR, WEB_DIR, ...extra });

/** Runs a CLI command; returns { status, out, key }. */
function cli(...args) {
  const r = spawnSync(process.execPath, [SERVER, ...args], { env: env(), encoding: 'utf8' });
  const out = `${r.stdout}${r.stderr}`;
  return { status: r.status, out, key: /Access key: (\S+)/.exec(out)?.[1] };
}

/** GET with a raw (possibly malformed) path. */
const get = (port, path) =>
  new Promise((done) => {
    const req = request({ host: '127.0.0.1', port, path, method: 'GET' }, (res) => {
      res.resume();
      res.on('end', () => done(res.statusCode));
    });
    req.on('error', (e) => done(`error ${e.code ?? e.message}`));
    req.end();
  });

/**
 * Any request: { status, headers, body (Buffer) }. `chunked`: send the body in pieces without a Content-Length.
 * A server that answers and closes before the body is read still gives its status.
 */
const http = (port, method, path, headers = {}, body = null, chunked = false) =>
  new Promise((done) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) }));
    });
    req.on('error', (e) => done({ status: `error ${e.code ?? e.message}`, headers: {}, body: Buffer.alloc(0) }));
    if (body && chunked) {
      let off = 0;
      const next = () => {
        while (off < body.length) {
          const piece = body.subarray(off, off + 1024 * 1024);
          off += piece.length;
          if (!req.write(piece)) return req.once('drain', next);
        }
        req.end();
      };
      next();
    } else req.end(body ?? undefined);
  });

/** Opens a sync connection: "connected" if it is still open after a moment, else "refused". */
const connect = (port, path) =>
  new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
    let opened = false;
    const finish = (result) => {
      clearTimeout(timer);
      ws.removeAllListeners();
      ws.on('error', () => {});
      ws.terminate();
      done(result);
    };
    const timer = setTimeout(() => finish(opened ? 'connected' : 'no answer'), 800);
    ws.on('open', () => (opened = true));
    ws.on('close', () => finish('refused'));
    ws.on('unexpected-response', () => finish('refused'));
    ws.on('error', () => finish('refused'));
  });

const port = await freePort();
const proc = spawn(process.execPath, [SERVER], { env: env({ PORT: String(port) }), stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
proc.stdout.on('data', (d) => (log += d));
proc.stderr.on('data', (d) => (log += d));
let exited = null;
proc.on('exit', (code, signal) => (exited = code ?? signal));

const alive = async (what) => {
  const status = await get(port, '/healthz');
  check(status === 200 && exited === null, `server still answers after ${what}`, `status ${status}, exited ${exited}\n${log}`);
};

try {
  // Users first (the server reads users.json on every connection, so order doesn't matter).
  const alice = cli('add-user', 'alice');
  check(alice.status === 0 && !!alice.key, 'add-user alice', alice.out);

  for (let i = 0; i < 50 && (await get(port, '/healthz')) !== 200; i++) await new Promise((r) => setTimeout(r, 100));
  check((await get(port, '/healthz')) === 200, '/healthz answers 200', log);

  check((await get(port, '/')) === 200, 'GET / serves the web app');
  const bad = await get(port, '/%');
  check(bad === 400, 'GET /% answers 400', `got ${bad}`);
  await alive('GET /%');
  check((await get(port, '/%E0%A4%A')) === 400, 'GET with a broken UTF-8 escape answers 400');
  await alive('a broken escape');

  check((await connect(port, '/u/constructor?key=x')) === 'refused', '/u/constructor?key=x is refused');
  await alive('/u/constructor');
  check((await connect(port, '/u/__proto__?key=x')) === 'refused', '/u/__proto__?key=x is refused');
  check((await connect(port, '/u/hasownproperty?key=x')) === 'refused', '/u/hasownproperty?key=x is refused');
  await alive('prototype names');

  check((await connect(port, `/u/alice?key=${alice.key}`)) === 'connected', 'alice connects with her key');
  check((await connect(port, '/u/alice?key=wrong')) === 'refused', 'a wrong key is refused');
  check((await connect(port, '/u/alice?key=')) === 'refused', 'an empty key is refused');
  check((await connect(port, '/u/alice')) === 'refused', 'no key is refused');
  check((await connect(port, `/u/bob?key=${alice.key}`)) === 'refused', "alice's key does not open an unknown user");
  await alive('refused connections');

  // "constructor" is an ordinary name.
  const ctor = cli('add-user', 'constructor');
  check(ctor.status === 0 && !!ctor.key, 'add-user constructor works', ctor.out);
  check((await connect(port, `/u/constructor?key=${ctor.key}`)) === 'connected', 'constructor connects with its key');
  check((await connect(port, '/u/constructor?key=x')) === 'refused', 'constructor with a wrong key is refused');
  check(cli('reset-key', 'constructor').status === 0, 'reset-key constructor works');
  check(cli('add-user', 'alice').status === 1, 'add-user alice again says it exists');
  check(cli('reset-key', 'nobody').status === 1, 'reset-key for an unknown user is refused');
  check(cli('reset-key', 'tostring').status === 1, 'reset-key tostring (no such user) is refused');

  // A damaged entry in users.json (short hash) refuses the user instead of throwing.
  const usersFile = join(DATA_DIR, 'users.json');
  const users = JSON.parse(readFileSync(usersFile, 'utf8'));
  writeFileSync(usersFile, JSON.stringify({ ...users, broken: { keyHash: 'abcd', createdAt: 'x' } }));
  check((await connect(port, '/u/broken?key=x')) === 'refused', 'a user with a damaged key hash is refused');
  writeFileSync(usersFile, JSON.stringify(users));
  await alive('a damaged users.json entry');

  // Names that would share a notes table ("a-b" and "a_b" both use notes_a_b) are refused.
  check(cli('add-user', 'a-b').status === 0, 'add-user a-b');
  const clash = cli('add-user', 'a_b');
  check(clash.status === 1 && /"a-b"/.test(clash.out), 'add-user a_b is refused while a-b exists', clash.out);
  check(cli('remove-user', 'a-b').status === 0, 'remove-user a-b');
  const clash2 = cli('add-user', 'a_b');
  check(clash2.status === 1 && /removed/.test(clash2.out), 'add-user a_b is still refused after a-b was removed (its notes stay)', clash2.out);
  const back = cli('add-user', 'a-b');
  check(back.status === 0 && !!back.key, 'a removed user can be added again (gets their notes back)', back.out);
  check((await connect(port, `/u/a-b?key=${back.key}`)) === 'connected', 'the re-added user connects');
  check((await connect(port, `/u/a_b?key=${back.key}`)) === 'refused', "a-b's key does not open a_b");
  check(!/a_b/.test(cli('list-users').out), 'list-users has no a_b');
  check(cli('add-user', 'a-b-c').status === 0 && cli('add-user', 'a_b_c').status === 1, 'a-b-c and a_b_c cannot both exist');

  // Tables left by users removed before removed names were kept: only taken over on purpose.
  const db = new DatabaseSync(join(DATA_DIR, 'notes.db'));
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  check(tables.includes('notes_a_b') && tables.includes('notes_alice'), 'notes keep the existing table names (notes_a_b, notes_alice)', tables.join(', '));
  db.exec('CREATE TABLE IF NOT EXISTS notes_old_user (x)');
  db.close();
  const orphan = cli('add-user', 'old-user');
  check(orphan.status === 1 && /--reuse-notes/.test(orphan.out), 'add-user over leftover notes asks for --reuse-notes', orphan.out);
  const reuse = cli('add-user', 'old-user', '--reuse-notes');
  check(reuse.status === 0 && !!reuse.key, 'add-user old-user --reuse-notes works', reuse.out);
  check(cli('add-user', 'old_user', '--reuse-notes').status === 1, '--reuse-notes never takes another current user\'s notes');

  // ---------- image files ----------
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(200_000)]);
  const pngName = `${createHash('sha256').update(png).digest('hex')}.png`;
  const img = (user, name = pngName) => `/images/${user}/${name}`;
  const as = (key) => ({ Authorization: `Bearer ${key}` });

  const pre = await http(port, 'OPTIONS', img('alice'), { Origin: 'http://127.0.0.1:8090', 'Access-Control-Request-Method': 'PUT' });
  check(
    pre.status === 204 && pre.headers['access-control-allow-origin'] === '*' && /authorization/i.test(pre.headers['access-control-allow-headers']),
    'image CORS preflight answers 204 and allows the Authorization header',
    JSON.stringify(pre.headers),
  );
  check(pre.headers['x-blau-images'] === '1', 'image answers carry X-Blau-Images');
  check((await http(port, 'HEAD', img('alice'))).status === 401, 'image HEAD without a key is refused (401)');
  check((await http(port, 'HEAD', img('alice'), as('wrong'))).status === 401, 'image HEAD with a wrong key is refused');
  check((await http(port, 'GET', img('alice'), { Authorization: alice.key })).status === 401, 'a key without "Bearer" is refused');
  const missing = await http(port, 'HEAD', img('alice'), as(alice.key));
  check(missing.status === 404 && missing.headers['x-blau-images'] === '1', 'a file not uploaded yet: HEAD 404 (with X-Blau-Images)');
  const put = await http(port, 'PUT', img('alice'), as(alice.key), png);
  check(put.status === 201, 'PUT stores the file (201)', `${put.status} ${put.body}`);
  const head = await http(port, 'HEAD', img('alice'), as(alice.key));
  check(head.status === 200 && Number(head.headers['content-length']) === png.length, 'HEAD 200 with its size after the upload');
  const got = await http(port, 'GET', img('alice'), as(alice.key));
  check(got.status === 200 && Buffer.compare(got.body, png) === 0, 'GET returns the same bytes');
  check(got.headers['content-type'] === 'application/octet-stream' && got.headers['x-content-type-options'] === 'nosniff', 'GET answers as plain bytes (nosniff)');
  check(readFileSync(join(DATA_DIR, 'images', 'alice', pngName)).equals(png), 'stored as DATA_DIR/images/<user>/<sha256>.<ext>');
  check((await http(port, 'PUT', img('alice'), as(alice.key), png)).status === 200, 'PUT of a file already there answers 200');
  const dora = cli('add-user', 'dora');
  check((await http(port, 'GET', img('alice'), as(dora.key))).status === 401, "another user's key can't read alice's image");
  check((await http(port, 'GET', img('dora'), as(dora.key))).status === 404, "alice's image isn't in another user's images");
  check((await http(port, 'PUT', img('alice'), as(alice.key), Buffer.from('x'))).status === 200, 'PUT with other bytes under a stored name changes nothing');
  check(readFileSync(join(DATA_DIR, 'images', 'alice', pngName)).equals(png), '… the stored file is unchanged');

  const other = randomBytes(1000);
  const wrongName = `${createHash('sha256').update('something else').digest('hex')}.jpg`;
  const mismatch = await http(port, 'PUT', img('alice', wrongName), as(alice.key), other);
  check(mismatch.status === 400, 'PUT of bytes that do not match the name is refused (400)', `${mismatch.status}`);
  check((await http(port, 'HEAD', img('alice', wrongName), as(alice.key))).status === 404, '… and nothing is stored');

  const bigName = `${'0'.repeat(64)}.jpg`;
  const declared = await http(port, 'PUT', img('alice', bigName), { ...as(alice.key), 'Content-Length': String(50 * 1024 * 1024 + 1) }, null);
  check(declared.status === 413, 'PUT announcing more than 50 MB is refused (413)', `${declared.status}`);
  const streamed = await http(port, 'PUT', img('alice', bigName), as(alice.key), Buffer.alloc(50 * 1024 * 1024 + 10), true);
  check(streamed.status === 413, 'PUT sending more than 50 MB without a length is refused (413)', `${streamed.status}`);
  check((await http(port, 'HEAD', img('alice', bigName), as(alice.key))).status === 404, '… and nothing is stored');
  const okBig = Buffer.alloc(5 * 1024 * 1024, 7);
  const okBigName = `${createHash('sha256').update(okBig).digest('hex')}.bmp`;
  check((await http(port, 'PUT', img('alice', okBigName), as(alice.key), okBig, true)).status === 201, 'a 5 MB file sent in chunks is stored');
  await alive('big uploads');

  check((await http(port, 'GET', '/images/alice/..', as(alice.key))).status === 404, 'GET /images/alice/.. answers 404');
  for (const bad of ['..%2F..%2Fusers.json', '...', '%2E%2E%2Fx', 'abc.png', `${'A'.repeat(64)}.png`, `${'0'.repeat(64)}.toolong`, `${'0'.repeat(64)}`, '']) {
    const r = await http(port, 'GET', img('alice', bad), as(alice.key));
    check(r.status === 400, `image name ${JSON.stringify(bad)} is refused (400)`, `${r.status}`);
  }
  check((await http(port, 'GET', '/images/alice', as(alice.key))).status === 404, 'GET /images/alice (no listing) answers 404');
  check((await http(port, 'GET', '/images/', as(alice.key))).status === 404, 'GET /images/ answers 404');
  check((await http(port, 'GET', `/images/Alice/${pngName}`, as(alice.key))).status === 404, 'a user name outside the rules answers 404');
  check((await http(port, 'GET', `/images/alice/x/${pngName}`, as(alice.key))).status === 404, 'deeper paths answer 404');
  check((await http(port, 'DELETE', img('alice'), as(alice.key))).status === 405, 'DELETE is not allowed (405)');
  check((await http(port, 'HEAD', img('alice'), as(alice.key))).status === 200, '… and the file is still there');
  check(!readdirSync(join(DATA_DIR, 'images', 'alice')).some((f) => f.endsWith('.part')), 'no half-written files are left behind');
  await alive('image requests');

  // A removed user can no longer connect.
  const carol = cli('add-user', 'carol');
  cli('remove-user', 'carol');
  check((await connect(port, `/u/carol?key=${carol.key}`)) === 'refused', 'a removed user is refused');
  check((await http(port, 'HEAD', img('carol'), as(carol.key))).status === 401, "a removed user's key opens no images");
  check(!/carol/.test(cli('list-users').out), 'list-users hides removed users');
  check(cli('reset-key', 'carol').status === 1, 'reset-key for a removed user is refused');
  check(cli('remove-user', 'nobody').status === 1, 'remove-user for an unknown user is refused');
  await alive('all checks');
} finally {
  proc.kill('SIGTERM');
  await new Promise((r) => (exited !== null ? r() : proc.on('exit', r)));
  rmSync(tmp, { recursive: true, force: true });
}

if (failed) {
  console.error(`\n${failed} server check(s) failed.\n--- server log ---\n${log}`);
  process.exit(1);
}
console.log('\nAll server checks passed.');
