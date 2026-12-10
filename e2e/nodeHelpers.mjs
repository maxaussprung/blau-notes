// Node-side helpers for e2e specs that need files and processes (the specs are typechecked without Node's types):
// a real sync server (server/index.mjs) on a free port with a temporary data folder, temporary files, hashes.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const freePort = () =>
  new Promise((done, fail) => {
    const s = createServer();
    s.on('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => (port === 8081 ? freePort().then(done, fail) : done(port))); // never the Expo dev server's port
    });
  });

/** Whether the sync server's packages are installed (cd server && npm ci). */
export const syncServerInstalled = () => existsSync('server/node_modules');

/** Starts the sync server with one user `user`; resolves once it answers. */
export async function startSyncServer(user) {
  const tmp = mkdtempSync(join(tmpdir(), 'notit-e2e-'));
  const env = { ...process.env, DATA_DIR: join(tmp, 'data'), WEB_DIR: join(tmp, 'web') };
  mkdirSync(env.WEB_DIR, { recursive: true });
  writeFileSync(join(env.WEB_DIR, 'index.html'), '<!doctype html>');
  const add = spawnSync(process.execPath, ['server/index.mjs', 'add-user', user], { env, encoding: 'utf8' });
  const key = /Access key: (\S+)/.exec(add.stdout)?.[1];
  if (!key) throw new Error(`add-user failed: ${add.stdout}${add.stderr}`);
  const port = await freePort();
  const proc = spawn(process.execPath, ['server/index.mjs'], { env: { ...env, PORT: String(port) }, stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (await fetch(`${url}/healthz`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    url,
    key,
    /** SHA-256 of a stored image file of `user`, or null when the server doesn't have it. */
    storedSha: (name) => {
      const f = join(env.DATA_DIR, 'images', user, name);
      return existsSync(f) ? sha256OfFile(f) : null;
    },
    stop() {
      proc.kill();
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}

/** SHA-256 (hex) of base64 data. */
export const sha256OfBase64 = (b64) => createHash('sha256').update(Buffer.from(b64, 'base64')).digest('hex');

const sha256OfFile = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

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
