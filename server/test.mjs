// Checks for the sync server: starts it on a free port with a temporary DATA_DIR and pokes at it.
//
//   node server/test.mjs        (or: npm run test:server)
//
// Needs server/node_modules (cd server && npm ci). Never uses port 8081 (the Expo dev server).

import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

  // A removed user can no longer connect.
  const carol = cli('add-user', 'carol');
  cli('remove-user', 'carol');
  check((await connect(port, `/u/carol?key=${carol.key}`)) === 'refused', 'a removed user is refused');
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
