#!/usr/bin/env node
// Old-data fixtures: notes saved by a released version, written by THAT version's own code.
//
//   node scripts/olddata/generate.mjs            every release tag (v*) that has no fixtures yet
//   node scripts/olddata/generate.mjs v0.1.6     just this tag (also: several tags, or --force to overwrite)
//
// For each tag: `git archive` the tag into a temporary folder, give it this checkout's node_modules (or run
// `npm ci` there when its TinyBase version differs), run scripts/olddata/sample.ts with the tag's own test loader,
// write scripts/fixtures/versions/<tag>/, remove the folder. `npm run test:olddata` then checks every fixture.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const FIXTURES = join(ROOT, 'scripts/fixtures/versions');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();

const force = process.argv.includes('--force');
const named = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const tags = named.length ? named : git('tag', '--list', 'v*').split('\n').filter(Boolean);
const todo = tags.filter((t) => force || !existsSync(join(FIXTURES, t, 'expected.json')));
if (!todo.length) {
  console.log('Every release tag has fixtures already.');
  process.exit(0);
}

const lockVersion = (lockFile, pkg) => JSON.parse(readFileSync(lockFile, 'utf8')).packages?.[`node_modules/${pkg}`]?.version;
const installed = JSON.parse(readFileSync(join(ROOT, 'node_modules/tinybase/package.json'), 'utf8')).version;

let failed = 0;
for (const tag of todo) {
  const commit = git('rev-list', '-n', '1', tag);
  const dir = mkdtempSync(join(tmpdir(), `olddata-${tag}-`));
  try {
    const tar = execFileSync('git', ['archive', '--format=tar', tag], { cwd: ROOT, maxBuffer: 1 << 30 });
    execFileSync('tar', ['-x', '-C', dir], { input: tar });
    const wanted = lockVersion(join(dir, 'package-lock.json'), 'tinybase');
    if (wanted === installed) {
      symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
    } else {
      console.log(`${tag} uses tinybase ${wanted} (installed: ${installed}) – installing its own dependencies…`);
      execFileSync('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
    }
    const out = join(FIXTURES, tag);
    if (force) for (const f of existsSync(out) ? readdirSync(out) : []) rmSync(join(out, f));
    const run = spawnSync(
      process.execPath,
      [
        '--no-warnings',
        '--import', './scripts/model-test/register.mjs',
        '--import', new URL('./capture.mjs', import.meta.url).href,
        join(ROOT, 'scripts/olddata/sample.ts'),
        out, tag, commit,
      ],
      { cwd: dir, stdio: 'inherit', env: { ...process.env, TZ: 'UTC' } },
    );
    if (run.status !== 0) {
      failed++;
      console.error(`${tag}: generating fixtures failed`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
process.exit(failed ? 1 : 0);
