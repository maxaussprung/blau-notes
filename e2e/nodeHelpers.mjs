// Node-side helpers for e2e specs that need files and processes (the specs are typechecked without Node's types):
// a real sync server (server/index.mjs) on a free port with a temporary data folder, temporary files, hashes.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

const freePort = () =>
  new Promise((done, fail) => {
    const s = createServer();
    s.on('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => (port === 8081 ? freePort().then(done, fail) : done(port))); // never the Expo dev server's port
    });
  });

/**
 * Starts the sync server with an empty data folder; resolves once it answers. `key` is a new sync key (24 words):
 * the app makes the account for it on its first connection. `quotaMb`: the space per sync key (QUOTA_MB).
 */
export async function startSyncServer({ quotaMb } = {}) {
  const tmp = mkdtempSync(join(tmpdir(), 'notit-e2e-'));
  const env = { ...process.env, DATA_DIR: join(tmp, 'data'), WEB_DIR: join(tmp, 'web'), NEW_ACCOUNTS_PER_DAY: '100' };
  if (quotaMb !== undefined) env.QUOTA_MB = String(quotaMb);
  mkdirSync(env.WEB_DIR, { recursive: true });
  writeFileSync(join(env.WEB_DIR, 'index.html'), '<!doctype html>');
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  let proc;
  const run = async () => {
    proc = spawn(process.execPath, ['server/index.mjs'], { env: { ...env, PORT: String(port) }, stdio: 'ignore' });
    for (let i = 0; i < 100; i++) {
      if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  await run();
  /** The stored image files (encrypted bytes) of every account. */
  const storedImages = () => {
    const db = new DatabaseSync(join(env.DATA_DIR, 'sync.db'), { readOnly: true });
    try {
      return db.prepare('SELECT data FROM images').all().map((r) => Buffer.from(r.data));
    } finally {
      db.close();
    }
  };
  return {
    url,
    key: generateMnemonic(wordlist, 256),
    /** How many image files the server stores. */
    imageCount: () => storedImages().length,
    /** Whether any stored file is the original file with this SHA-256 (it must not be: they are encrypted). */
    storesPlain: (sha) => storedImages().some((b) => createHash('sha256').update(b).digest('hex') === sha),
    /** Stops the server but keeps its data: start it again with resume(). */
    pause: () =>
      new Promise((done) => {
        proc.once('exit', done);
        proc.kill();
      }),
    /** Starts the paused server again, at the same address, with its data. */
    resume: run,
    stop() {
      proc.kill();
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}

/** Where to save screenshots for review (SHOTS_DIR), or '' when none are wanted. */
export const shotsDir = () => process.env.SHOTS_DIR ?? '';

/** SHA-256 (hex) of base64 data. */
export const sha256OfBase64 = (b64) => createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');

/** Size in bytes of base64 data. */
export const sizeOfBase64 = (b64) => Buffer.from(b64, 'base64').length;

const tempDirs = [];
process.on('exit', () => tempDirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** Writes base64 data to a new temporary file named `name` (removed when the test run ends); returns its path. */
export function tempFile(name, b64) {
  const dir = mkdtempSync(join(tmpdir(), 'notit-e2e-file-'));
  tempDirs.push(dir);
  const path = join(dir, name);
  writeFileSync(path, Buffer.from(b64, 'base64'));
  return path;
}

/** The backup file each released version exported (scripts/fixtures/versions/<tag>/backup.zip or .json). */
export function releasedBackups() {
  const root = join('scripts', 'fixtures', 'versions');
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => {
      const file = readdirSync(join(root, d.name)).find((f) => /^backup\.(zip|json)$/.test(f));
      return { tag: d.name, path: file ? join(root, d.name, file) : '' };
    });
}
