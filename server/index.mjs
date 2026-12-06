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

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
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

function checkKey(name, key) {
  const user = getUser(loadUsers(), name);
  if (typeof user?.keyHash !== 'string' || !KEY_HASH.test(user.keyHash)) return false;
  if (typeof key !== 'string' || !key) return false;
  const expected = Buffer.from(user.keyHash, 'hex');
  const actual = hash(key);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ---------- CLI ----------

const [cmd, arg] = process.argv.slice(2);
if (cmd) {
  const name = (arg ?? '').toLowerCase();
  const needName = () => {
    if (!USERNAME.test(name)) {
      console.error('Usernames: lowercase letters, digits, "-" or "_", max 32 chars.');
      process.exit(1);
    }
  };
  if (cmd === 'add-user' || cmd === 'reset-key') {
    needName();
    const exists = !!getUser(loadUsers(), name);
    if (cmd === 'add-user' && exists) {
      console.error(`User "${name}" already exists. Use reset-key to issue a new key.`);
      process.exit(1);
    }
    if (cmd === 'reset-key' && !exists) {
      console.error(`No user "${name}".`);
      process.exit(1);
    }
    const key = issueKey(name);
    console.log(`\nUser:       ${name}\nAccess key: ${key}\n\nEnter both in the app under Settings → Sync. The key is shown only once.\n`);
  } else if (cmd === 'remove-user') {
    needName();
    const users = loadUsers();
    delete users[name];
    saveUsers(users);
    console.log(`Removed access for "${name}". Their notes remain in ${join(DATA_DIR, 'notes.db')}.`);
  } else if (cmd === 'list-users') {
    for (const [n, u] of Object.entries(loadUsers())) console.log(`${n}\t(created ${u.createdAt})`);
  } else {
    console.error('Unknown command. Use add-user, reset-key, remove-user or list-users.');
    process.exit(1);
  }
  process.exit(0);
}

// ---------- sync ----------

const db = new DatabaseSync(join(DATA_DIR, 'notes.db'));
db.exec('PRAGMA journal_mode = WAL;');

/** "u/alice" → "alice", anything else → undefined. */
function userOfPath(pathId) {
  const m = /^u\/([a-z0-9][a-z0-9_-]{0,31})$/.exec(String(pathId ?? ''));
  return m?.[1];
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
    return createSqliteNodePersister(createMergeableStore(), db, `notes_${user.replace(/-/g, '_')}`);
  },
});

server.listen(PORT, () => {
  const users = Object.keys(loadUsers());
  console.log(`Blau Notes server on :${server.address().port} · data ${DATA_DIR} · web ${WEB_DIR}`);
  if (!users.length) console.log('No users yet. Create one with: node index.mjs add-user <name>');
});

const shutdown = async () => {
  await wsServer.destroy();
  server.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
