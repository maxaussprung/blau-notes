/**
 * First-run checks (src/data/firstRun.ts): a fresh device's welcome space makes way for the account's notes after
 * the first sync only while nobody has edited anything on this device – read when the sync completes, not when it
 * starts – and changes merged in (sync, another tab) or housekeeping (tree repair) don't count as an edit.
 *
 *   npm run test:firstrun
 */
import { createMergeableStore } from 'tinybase';
import { dropPristineSeed, seedFirstRun, watchFirstEdit } from '@/data/firstRun';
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

/** The account's notes as another device wrote them, merged in like the synchronizer does. */
function accountArrives(title = 'From the account') {
  const other = createMergeableStore();
  other.setRow('spaces', 'acct', { rootPageId: 'acct-root', order: 5, color: 'blue', trashedAt: 0, createdAt: 1 });
  other.setRow('pages', 'acct-root', { spaceId: 'acct', parentBlockId: '', title, createdAt: 1, updatedAt: 1 });
  other.setRow('blocks', 'acct-b', { pageId: 'acct-root', type: 'text', text: 'synced note', indent: 0, order: 1, createdAt: 1, updatedAt: 1 });
  store.applyMergeableChanges(other.getMergeableContent());
}

/** A brand-new device: empty store, welcome space seeded, first-edit watch on (as app/_layout.tsx does). */
function freshDevice() {
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  localStore.delValues();
  const seed = seedFirstRun()!;
  const stop = watchFirstEdit();
  return { seed, stop };
}

const seedState = (seed: string) => ({
  live: M.liveSpaceIds().includes(seed),
  trashed: !!store.getCell('spaces', seed, 'trashedAt'),
  exists: store.hasRow('spaces', seed),
});

// Untouched welcome space + the account's spaces arrive → it goes to the Trash (not deleted for good).
{
  const { seed, stop } = freshDevice();
  eq('fresh device: pristine', localStore.getValue('pristine'), true);
  accountArrives();
  eq('a remote merge alone is not an edit', localStore.getValue('pristine'), true);
  M.repairTree();
  eq('a tree repair is not an edit', localStore.getValue('pristine'), true);
  eq('untouched seed + other spaces: dropped', dropPristineSeed(), true);
  eq('dropped to the Trash, not deleted forever', seedState(seed), { live: false, trashed: true, exists: true });
  eq('the account’s space stays', M.liveSpaceIds(), ['acct']);
  eq('dropped only once', dropPristineSeed(), false);
  stop();
}

// The welcome space is edited after sync started but before the first sync completes → kept.
{
  const { seed, stop } = freshDevice();
  // (startSync runs here; the server isn't reachable yet.)
  const root = String(store.getCell('spaces', seed, 'rootPageId'));
  const first = M.liveBlockIds(root)[0];
  M.updateBlock(first, { text: 'My own notes' });
  eq('a local edit clears pristine', localStore.getValue('pristine'), false);
  accountArrives(); // the first sync finally completes
  eq('edited seed: not dropped', dropPristineSeed(), false);
  eq('edited seed: kept', seedState(seed), { live: true, trashed: false, exists: true });
  eq('edited seed: the text is still there', store.getCell('blocks', first, 'text'), 'My own notes');
  stop();
}

// Any local edit counts, not only one inside the welcome space (e.g. a new space of one's own).
{
  const { seed, stop } = freshDevice();
  M.createSpace('Mine');
  accountArrives();
  eq('another local edit: seed kept', [dropPristineSeed(), seedState(seed).live], [false, true]);
  stop();
}

// An account with no notes yet: the welcome space stays (and syncs up).
{
  const { seed, stop } = freshDevice();
  eq('no other spaces: kept', [dropPristineSeed(), seedState(seed).live], [false, true]);
  eq('…and still pristine for a later sync', localStore.getValue('pristine'), true);
  stop();
}

// Data that existed before (not a fresh device): nothing is seeded, nothing dropped.
{
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  localStore.delValues();
  accountArrives();
  eq('existing data: no seed', seedFirstRun(), undefined);
  eq('existing data: nothing dropped', dropPristineSeed(), false);
}

if (fails) {
  console.log(`\n${fails} failed`);
  process.exit(1);
}
console.log('\nall passed');
