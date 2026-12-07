// Blau Notes sync server: hosts the web app and syncs each user's notes over WebSockets.
//
//   node index.mjs                    start the server
//   node index.mjs add-user <name>    create a user and print their access key
//   node index.mjs reset-key <name>   issue a new access key (old one stops working)
//   node index.mjs remove-user <name> revoke access (their notes stay in the database)
//   node index.mjs list-users
//
// Env: PORT (8080), DATA_DIR (./data), WEB_DIR (./web)
//
// Every user has their own isolated MergeableStore, synced on the path /u/<username>.
// Clients authenticate with ?key=<access key>. Keys are random and stored only as hashes.
//
// Image files (kept outside the notes, named by the SHA-256 of their bytes) go over plain HTTP with the same key:
//   HEAD / GET / PUT /images/<username>/<sha256>.<ext>    Authorization: Bearer <access key>
// stored as files in DATA_DIR/images/<username>/ – see "images" below.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createMergeableStore } from 'tinybase';
import { createSqliteNodePersister } from 'tinybase/persisters/persister-sqlite-node';
import { createWsServer } from 'tinybase/synchronizers/synchronizer-ws-server';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT ?? 8080);
const DATA_DIR = resolve(process.env.DATA_DIR ?? './data');
const WEB_DIR = resolve(process.env.WEB_DIR ?? './web');
const USERS_FILE = join(DATA_DIR, 'users.json');
const USERNAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;

mkdirSync(DATA_DIR, { recursive: true });

// ---------- users ----------

const hash = (key) => createHash('sha256').update(key).digest();

const KEY_HASH = /^[0-9a-f]{64}$/; // hex SHA-256

/** users.json as an object without a prototype: a name like "constructor" is never an inherited property. */
function loadUsers() {
  const users = Object.create(null);
  if (!existsSync(USERS_FILE)) return users;
  for (const [name, user] of Object.entries(JSON.parse(readFileSync(USERS_FILE, 'utf8')) ?? {})) users[name] = user;
  return users;
}

/** The user's own entry, never something inherited. */
const getUser = (users, name) => (Object.hasOwn(users, name) ? users[name] : undefined);

function saveUsers(users) {
  writeFileSync(USERS_FILE, JSON.stringify(users, null, 2) + '\n', { mode: 0o600 });
}

function issueKey(name) {
  const users = loadUsers();
  const key = randomBytes(24).toString('base64url');
  users[name] = { keyHash: hash(key).toString('hex'), createdAt: getUser(users, name)?.createdAt ?? new Date().toISOString() };
  saveUsers(users);
  return key;
}

/** A user who can sign in. Removed users keep an entry without a key (see remove-user). */
const isActive = (user) => typeof user?.keyHash === 'string';

function checkKey(name, key) {
  const user = getUser(loadUsers(), name);
  if (!isActive(user) || !KEY_HASH.test(user.keyHash)) return false;
  if (typeof key !== 'string' || !key) return false;
  const expected = Buffer.from(user.keyHash, 'hex');
  const actual = hash(key);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ---------- where each user's notes live ----------

/**
 * The table in notes.db holding a user's notes. On its own this is not one-to-one ("a-b" and "a_b" both
 * give notes_a_b), but it is what every existing deployment's tables are named, so it stays: changing it
 * would leave existing users looking at an empty table. Instead the CLI keeps it one-to-one: add-user
 * refuses a name whose table belongs to another user in users.json, and remove-user keeps the removed name
 * in users.json (without a key) so its table stays reserved for it.
 */
const tableOf = (name) => `notes_${name.replace(/-/g, '_')}`;

/** Other users (active or removed) whose notes live in the same table as `name`. */
const sharingTable = (users, name) => Object.keys(users).filter((n) => n !== name && tableOf(n) === tableOf(name));

/** Whether notes.db already has this table – e.g. from a user removed before removed names were kept. */
function tableExists(table) {
  const file = join(DATA_DIR, 'notes.db');
  if (!existsSync(file)) return false;
  const ro = new DatabaseSync(file, { readOnly: true });
  try {
    ro.exec('PRAGMA busy_timeout = 5000;'); // the running server may be writing: wait instead of "database is locked"
    return !!ro.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  } finally {
    ro.close();
  }
}

// ---------- CLI ----------

const [cmd, arg, ...flags] = process.argv.slice(2);
if (cmd) {
  const name = (arg ?? '').toLowerCase();
  const needName = () => {
    if (!USERNAME.test(name)) {
      console.error('Usernames: lowercase letters, digits, "-" or "_", max 32 chars.');
      process.exit(1);
    }
  };
  const fail = (message) => {
    console.error(message);
    process.exit(1);
  };
  if (cmd === 'add-user' || cmd === 'reset-key') {
    needName();
    const users = loadUsers();
    const user = getUser(users, name);
    if (cmd === 'add-user') {
      if (isActive(user)) fail(`User "${name}" already exists. Use reset-key to issue a new key.`);
      const [other] = sharingTable(users, name);
      if (other) {
        const removed = isActive(getUser(users, other)) ? '' : ' (removed – their notes are kept)';
        fail(
          `"${name}" can't be used: its notes would be stored together with the user "${other}"${removed}, ` +
            `because "-" and "_" count as the same. Pick another name.`,
        );
      }
      // A table without any user in users.json: left by a user removed before removed names were kept.
      if (!user && tableExists(tableOf(name)) && !flags.includes('--reuse-notes')) {
        fail(
          `notes.db already holds notes for a removed user named "${name}" (or the same with "-" and "_" swapped).\n` +
            `If this is that person, run: add-user ${name} --reuse-notes   – they get those notes back.\n` +
            `Otherwise pick another name.`,
        );
      }
    }
    if (cmd === 'reset-key' && !isActive(user)) {
      fail(user ? `"${name}" was removed. Use add-user to give them access again.` : `No user "${name}".`);
    }
    const key = issueKey(name);
    const back = cmd === 'add-user' && user ? ' Their earlier notes are back.' : '';
    console.log(`\nUser:       ${name}\nAccess key: ${key}\n\nEnter both in the app under Settings → Sync. The key is shown only once.${back}\n`);
  } else if (cmd === 'remove-user') {
    needName();
    const users = loadUsers();
    const user = getUser(users, name);
    if (!isActive(user)) fail(`No user "${name}".`);
    // The name stays (without a key) so no other user can be created on top of the same notes.
    users[name] = { createdAt: user.createdAt, removedAt: new Date().toISOString() };
    saveUsers(users);
    console.log(
      `Removed access for "${name}". Their notes remain in ${join(DATA_DIR, 'notes.db')}; add-user ${name} gives them back.`,
    );
  } else if (cmd === 'list-users') {
    for (const [n, u] of Object.entries(loadUsers())) if (isActive(u)) console.log(`${n}\t(created ${u.createdAt})`);
  } else {
    console.error('Unknown command. Use add-user, reset-key, remove-user or list-users.');
    process.exit(1);
  }
  process.exit(0);
}

// ---------- sync ----------

const db = new DatabaseSync(join(DATA_DIR, 'notes.db'));
db.exec('PRAGMA busy_timeout = 5000;'); // a CLI command may be reading: wait instead of failing to start
db.exec('PRAGMA journal_mode = WAL;');

/** "u/alice" → "alice", anything else → undefined. */
function userOfPath(pathId) {
  const m = /^u\/([a-z0-9][a-z0-9_-]{0,31})$/.exec(String(pathId ?? ''));
  return m?.[1];
}

// ---------- images ----------

const IMAGES_DIR = join(DATA_DIR, 'images');
/** The largest image file accepted (the app refuses bigger ones when they are added). */
const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
/** `<sha256 hex>.<extension>`: nothing else can name a file, so no path can leave the user's folder. */
const IMAGE_NAME = /^([0-9a-f]{64})\.([a-z0-9]{1,5})$/;
const IMAGE_PATH = /^\/images\/([^/]*)\/([^/]*)$/;

// Every answer under /images says this server stores images: the app believes nothing without it (an older server
// answers these paths with its web app). Any origin may ask (the desktop app, a dev server): the key travels in a
// header, never in a cookie, so a foreign page has nothing to borrow.
const IMAGE_HEADERS = {
  'X-Blau-Images': '1',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, PUT, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Expose-Headers': 'X-Blau-Images',
  'Access-Control-Max-Age': '600',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

function imageAnswer(res, status, text = '', extra = {}) {
  res.writeHead(status, { ...IMAGE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8', ...extra });
  res.end(text);
}

/** HEAD, GET and PUT of one image file; `pathname` is the raw (still %-escaped) path. */
function handleImage(req, res, pathname) {
  if (req.method === 'OPTIONS') return imageAnswer(res, 204);
  const m = IMAGE_PATH.exec(pathname);
  const user = m?.[1] ?? '';
  const name = m?.[2] ?? '';
  if (!m || !USERNAME.test(user)) return imageAnswer(res, 404, 'Not found');
  const auth = /^Bearer (.+)$/.exec(req.headers.authorization ?? '');
  if (!checkKey(user, auth?.[1])) {
    console.warn(`Refused image request for user "${user}"`);
    return imageAnswer(res, 401, 'Wrong user name or access key');
  }
  const file = IMAGE_NAME.exec(name);
  if (!file) return imageAnswer(res, 400, 'Not an image file name');
  const dir = join(IMAGES_DIR, user);
  const path = join(dir, name);
  const stat = existsSync(path) ? statSync(path) : null;

  if (req.method === 'HEAD' || req.method === 'GET') {
    if (!stat) return imageAnswer(res, 404, 'Not found');
    // Always as plain bytes: the app makes the picture from them; a browser opening the URL can't run anything.
    const headers = { ...IMAGE_HEADERS, 'Content-Type': 'application/octet-stream', 'Content-Length': stat.size };
    if (req.method === 'HEAD') {
      res.writeHead(200, headers);
      return res.end();
    }
    const stream = createReadStream(path);
    stream.on('error', () => (res.headersSent ? res.destroy() : imageAnswer(res, 500, 'Could not read the file')));
    stream.once('open', () => {
      res.writeHead(200, headers);
      stream.pipe(res);
    });
    res.on('close', () => stream.destroy());
    return;
  }

  if (req.method !== 'PUT') return imageAnswer(res, 405, 'Method not allowed', { Allow: 'GET, HEAD, PUT, OPTIONS' });
  const tooBig = () => {
    // Say so and close the connection: what is still coming isn't read.
    imageAnswer(res, 413, `Images can be at most ${MAX_IMAGE_BYTES / 1024 / 1024} MB`, { Connection: 'close' });
  };
  if (Number(req.headers['content-length'] ?? 0) > MAX_IMAGE_BYTES) return tooBig();
  if (stat) {
    // Same name, same bytes: nothing to do (a file is never replaced).
    req.resume();
    return imageAnswer(res, 200, 'Already stored');
  }
  mkdirSync(dir, { recursive: true });
  const part = join(dir, `.${name}.${randomBytes(6).toString('hex')}.part`);
  const out = createWriteStream(part, { mode: 0o600 });
  const sha = createHash('sha256');
  let size = 0;
  let failed = false;
  const fail = (answer) => {
    if (failed) return;
    failed = true;
    out.destroy();
    rmSync(part, { force: true });
    answer();
  };
  req.on('data', (chunk) => {
    if (failed) return;
    size += chunk.length;
    if (size > MAX_IMAGE_BYTES) return fail(tooBig);
    sha.update(chunk);
    out.write(chunk);
  });
  req.on('error', () => fail(() => res.destroy()));
  req.on('aborted', () => fail(() => res.destroy()));
  out.on('error', (err) => {
    if (failed) return; // writes still queued when the upload was given up
    console.error(`Could not store image ${user}/${name}:`, err);
    fail(() => imageAnswer(res, 500, 'Could not store the file'));
  });
  req.on('end', () => {
    if (failed) return;
    out.end(() => {
      if (failed) return;
      if (sha.digest('hex') !== file[1]) return fail(() => imageAnswer(res, 400, 'The file does not match its name'));
      try {
        renameSync(part, path); // complete files only: a dropped upload never leaves half an image behind
      } catch (err) {
        console.error(`Could not store image ${user}/${name}:`, err);
        return fail(() => imageAnswer(res, 500, 'Could not store the file'));
      }
      imageAnswer(res, 201, 'Stored');
    });
  });
}

// ---------- static web app ----------

const TYPES = {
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

function sendFile(res, path, immutable) {
  const stream = createReadStream(path);
  // A file that vanished or can't be read must not take the process down.
  stream.on('error', (err) => {
    console.warn(`Could not read ${path}: ${err.code ?? err.message}`);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end('Could not read file');
    } else res.destroy();
  });
  stream.once('open', () => {
    res.writeHead(200, {
      'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
      'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    stream.pipe(res);
  });
  res.on('close', () => stream.destroy());
}

function plain(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain' });
  res.end(text);
}

function handleRequest(req, res) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/healthz') return plain(res, 200, 'ok');
  if (url.pathname === '/images' || url.pathname.startsWith('/images/')) return handleImage(req, res, url.pathname);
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
  const file = resolve(WEB_DIR, rel);
  if (file.startsWith(WEB_DIR) && existsSync(file) && statSync(file).isFile()) {
    return sendFile(res, file, rel.startsWith('_expo/static/'));
  }
  // Single-page app: every other route renders index.html.
  const index = join(WEB_DIR, 'index.html');
  if (existsSync(index)) return sendFile(res, index, false);
  plain(res, 404, 'Web app not built. Run: npx expo export --platform web');
}

// No single request may take the server (and everyone's sync) down.
const server = createServer((req, res) => {
  try {
    handleRequest(req, res);
  } catch (err) {
    console.error(`Request ${req.method} ${req.url} failed:`, err);
    if (!res.headersSent) plain(res, 500, 'Internal error');
    else res.destroy();
  }
});

const wsServer = createWsServer(new WebSocketServer({ server, maxPayload: 32 * 1024 * 1024 }), {
  authorize: (pathId, request) => {
    try {
      const user = userOfPath(pathId);
      const key = new URL(request.url ?? '/', 'http://localhost').searchParams.get('key');
      if (user && checkKey(user, key)) return {};
    } catch (err) {
      console.error(`Key check failed for path "${pathId}":`, err); // e.g. users.json unreadable
    }
    console.warn(`Refused sync connection for path "${pathId}"`);
    return undefined;
  },
  createPersisterForPath: (pathId) => {
    const user = userOfPath(pathId);
    if (!user) return undefined;
    // One table per user inside notes.db.
    return createSqliteNodePersister(createMergeableStore(), db, tableOf(user));
  },
});

server.listen(PORT, () => {
  const all = loadUsers();
  const users = Object.keys(all).filter((n) => isActive(all[n]));
  console.log(`Blau Notes server on :${server.address().port} · data ${DATA_DIR} · web ${WEB_DIR}`);
  if (!users.length) console.log('No users yet. Create one with: node index.mjs add-user <name>');
  // Created before add-user refused such names: these users already share one set of notes.
  const shared = Object.keys(all).filter((n) => sharingTable(all, n).length);
  if (shared.length) console.warn(`Warning: these users share one set of notes ("-" and "_" count as the same): ${shared.join(', ')}`);
});

const shutdown = async () => {
  await wsServer.destroy();
  server.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
