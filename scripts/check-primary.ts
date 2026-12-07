/**
 * Primary space checks (primarySpaceId / setPrimarySpace in src/data/model.ts): the ★ space that opens at start.
 * Exactly one, the latest `primaryAt` among live spaces, else the first live space; it survives trash/restore,
 * sync merges both ways and backups (old backups without the cell still import).
 *
 *   npm run test:primary
 */
import { createMergeableStore } from 'tinybase';
import { createBackup, importBackup, parseBackup } from '@/data/backup';
import { seedFirstRun } from '@/data/firstRun';
import { localStore } from '@/data/local';
import * as M from '@/data/model';
import { store } from '@/data/store';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails++;
    console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`);
  } else console.log(`✓ ${name}`);
};

const reset = () => store.setMergeableContent(createMergeableStore().getMergeableContent());

reset();
eq('no spaces: no primary', M.primarySpaceId(), undefined);
const a = M.createSpace('A').spaceId;
const b = M.createSpace('B').spaceId;
const c = M.createSpace('C').spaceId;
eq('no primaryAt: the first live space', M.primarySpaceId(), a);
eq('a new space has no primaryAt', store.getCell('spaces', c, 'primaryAt'), undefined);

M.setPrimarySpace(b);
eq('starred: that space', M.primarySpaceId(), b);
M.setPrimarySpace(c);
eq('starring another moves it', M.primarySpaceId(), c);
const atC = store.getCell('spaces', c, 'primaryAt');
M.setPrimarySpace(c);
eq('starring the primary again changes nothing', store.getCell('spaces', c, 'primaryAt'), atC);

// A device whose clock is behind still wins when the star is given there.
store.setCell('spaces', b, 'primaryAt', Date.now() + 10 * 60_000);
eq('(a star from a clock ahead)', M.primarySpaceId(), b);
M.setPrimarySpace(a);
eq('starring on a slow clock still wins', M.primarySpaceId(), a);
eq('…with a primaryAt above every other', Number(store.getCell('spaces', a, 'primaryAt')) > Number(store.getCell('spaces', b, 'primaryAt')), true);

// Trash and restore.
M.trashSpace(a);
eq('primary trashed: the one starred before takes over', M.primarySpaceId(), b);
M.trashSpace(b);
eq('…and the one before that', M.primarySpaceId(), c);
M.restoreSpace(a);
eq('restored: the latest star is back', M.primarySpaceId(), a);
M.restoreSpace(b);
M.deleteSpaceForever(a);
eq('deleted forever: the previous star', M.primarySpaceId(), b);

// Ties (same primaryAt) are broken by id, the same on every device.
store.setCell('spaces', b, 'primaryAt', 5e15);
store.setCell('spaces', c, 'primaryAt', 5e15);
eq('tie: the larger id', M.primarySpaceId(), b > c ? b : c);

// Two devices star different spaces while apart; after merging both ways both agree on one primary.
{
  reset();
  const x = M.createSpace('X').spaceId;
  const y = M.createSpace('Y').spaceId;
  const z = M.createSpace('Z').spaceId;
  const other = createMergeableStore();
  other.setMergeableContent(store.getMergeableContent());
  M.setPrimarySpace(y); // here
  const t0 = Date.now();
  while (Date.now() <= t0 + 1); // a moment later
  M.setPrimarySpace(z, other); // there
  eq('apart: each device has its own star', [M.primarySpaceId(), M.primarySpaceId(other)], [y, z]);
  const here = store.getMergeableContent();
  store.applyMergeableChanges(other.getMergeableContent());
  other.applyMergeableChanges(here);
  eq('merged both ways: both agree', M.primarySpaceId(), M.primarySpaceId(other));
  eq('…on the later star', M.primarySpaceId(), z);
  eq('…exactly one primary', M.liveSpaceIds().filter((s) => s === M.primarySpaceId()).length, 1);
  void x;
}

// Backups: the star round-trips; an older backup without the cell imports (first space opens).
{
  reset();
  const p = M.createSpace('P').spaceId;
  const q = M.createSpace('Q').spaceId;
  M.setPrimarySpace(q);
  const parsed = parseBackup(JSON.stringify(await createBackup()));
  eq('backup parses', parsed.ok, true);
  if (parsed.ok) {
    reset();
    await importBackup(parsed.backup, 'replace');
    eq('backup round trip keeps the star', M.primarySpaceId(), q);

    // Merge: a later star in the backup wins over this device's earlier one (spaces have no updatedAt).
    reset();
    await importBackup(JSON.parse(JSON.stringify(parsed.backup)), 'replace');
    M.setPrimarySpace(p);
    const later = JSON.parse(JSON.stringify(parsed.backup));
    later.tables.spaces[q].primaryAt = Date.now() + 60_000;
    await importBackup(later, 'merge');
    eq('merge import: the later star wins', M.primarySpaceId(), q);
    const earlier = JSON.parse(JSON.stringify(parsed.backup));
    earlier.tables.spaces[q].primaryAt = 1;
    await importBackup(earlier, 'merge');
    eq('merge import: an earlier star does not move it', M.primarySpaceId(), q);

    const old = JSON.parse(JSON.stringify(parsed.backup));
    for (const row of Object.values(old.tables.spaces) as Record<string, unknown>[]) delete row.primaryAt;
    const oldParsed = parseBackup(JSON.stringify(old));
    eq('old backup without primaryAt parses', [oldParsed.ok, oldParsed.ok && oldParsed.summary.skipped], [true, 0]);
    if (oldParsed.ok) {
      reset();
      await importBackup(oldParsed.backup, 'replace');
      eq('old backup: the first space is primary', M.primarySpaceId(), M.liveSpaceIds()[0]);
    }

    const bad = JSON.parse(JSON.stringify(parsed.backup));
    bad.tables.spaces[q].primaryAt = 'soon';
    const badParsed = parseBackup(JSON.stringify(bad));
    eq('a damaged primaryAt is dropped, the space kept', badParsed.ok && [badParsed.summary.skipped, 'primaryAt' in badParsed.backup.tables.spaces![q]], [0, false]);
  }
}

// The welcome space is seeded without a star, so a synced space that has one wins.
{
  reset();
  localStore.delValues();
  const seed = seedFirstRun()!;
  eq('welcome space: no primaryAt', store.getCell('spaces', seed, 'primaryAt'), undefined);
  const acct = createMergeableStore();
  acct.setRow('spaces', 'acct', { rootPageId: 'acct-root', order: 0, color: 'blue', trashedAt: 0, createdAt: 1, primaryAt: 1 });
  acct.setRow('pages', 'acct-root', { spaceId: 'acct', parentBlockId: '', title: 'Mine', createdAt: 1, updatedAt: 1 });
  store.applyMergeableChanges(acct.getMergeableContent());
  eq('synced starred space outranks the welcome space', M.primarySpaceId(), 'acct');
}

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
console.log('\nall passed');
