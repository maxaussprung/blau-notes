/**
 * Old-data check: notes saved by every released version still open with the current code – complete and
 * unchanged. For each scripts/fixtures/versions/<tag>/ (written by that release's own code, see
 * scripts/olddata/generate.mjs and the README there), the current code
 *
 *   1. checks what happens to the saved notes (IndexedDB) at start: releases before the rename to Notit saved them
 *      under other database names, which the app no longer reads (no migration, by decision – the notes come
 *      back through sync or a backup). So the app starts empty and leaves the old databases untouched (1a).
 *      The stored format itself is unchanged: the same content under the current names opens the way the app
 *      starts (persist.web.ts, then seedFirstRun, ensureSpaceColors and repairTree as in app/_layout.tsx) and is
 *      written back unchanged (1b),
 *   2. imports the backup file that release exported (merge into an empty device),
 *   3. round-trips that: export a backup now → import it (merge into an empty device, and replace over a new
 *      device's welcome space),
 *   4. takes the notes from that release's sync server storage (SQLite) the way sync merges them in.
 *
 * Each time it compares against expected.json, which the OLD release wrote: every table, row and cell identical
 * (text and formatting, trash state, order, colours …), the same live spaces, per page the same live blocks in
 * the same order, liveness and path, the same table cells – plus the tree invariants (every block on a page,
 * every non-root page owned by exactly one page block, …).
 *
 *   npm run test:olddata
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMergeableStore } from 'tinybase';
import { createSqliteNodePersister } from 'tinybase/persisters/persister-sqlite-node';
import { installBrowserGlobals, type IdbDump } from './olddata/fakeIndexedDb.ts';
// The model-test loader stubs TinyBase's IndexedDB persister (for check-persist.ts); this check needs the real one,
// on the fake IndexedDB above. `/with-schemas` is the same module under a name the loader doesn't stub.
import { createIndexedDbPersister } from 'tinybase/persisters/persister-indexed-db/with-schemas';

(globalThis as any).__createIndexedDbPersister ??= createIndexedDbPersister;

// Before persist.web.ts (and TinyBase's IndexedDB persister) load.
const idb = installBrowserGlobals();
const { createBackup, importBackup, parseBackup } = await import('@/data/backup');
const { seedFirstRun } = await import('@/data/firstRun');
const { localStore } = await import('@/data/local');
const M = await import('@/data/model');
const { store } = await import('@/data/store');
const persist = await import('@/data/persist.web');
const { readBackupFile, zipBackup } = await import('@/lib/backupZip');

type Tables = Record<string, Record<string, Record<string, unknown>>>;
type Expected = {
  tag: string;
  backupFile: string;
  counts: Record<string, number>;
  liveSpaces: string[];
  pages: Record<string, { title: string; spaceId: string; alive: boolean; path: string[]; liveBlocks: string[] }>;
  tableBlocks: Record<string, string[][]>;
  tables: Tables;
};

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const FIXTURES = join(ROOT, 'scripts/fixtures/versions');
const FILES = ['expected.json', 'indexeddb.json', 'server-sqlite.json'];

let fails = 0;
const fail = (msg: string) => {
  fails++;
  console.log(`✗ ${msg}`);
};

/** A brand-new device: empty notes store, empty device-local store. */
function reset() {
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  localStore.delTables().delValues();
}

const show = (v: unknown) => (v === undefined ? '(none)' : JSON.stringify(v));

/** Every difference between two sets of tables, cell by cell. */
function tableDiffs(got: Tables, want: Tables): string[] {
  const out: string[] = [];
  for (const t of new Set([...Object.keys(want), ...Object.keys(got)])) {
    const g = got[t] ?? {};
    const w = want[t] ?? {};
    for (const id of new Set([...Object.keys(w), ...Object.keys(g)])) {
      if (!(id in g)) out.push(`${t}/${id} is missing (${show(w[id])})`);
      else if (!(id in w)) out.push(`${t}/${id} was added (${show(g[id])})`);
      else {
        for (const c of new Set([...Object.keys(w[id]), ...Object.keys(g[id])])) {
          if (!Object.is(g[id][c], w[id][c])) out.push(`${t}/${id}.${c}: ${show(w[id][c])} became ${show(g[id][c])}`);
        }
      }
    }
  }
  return out;
}

/** The tree invariants, checked on the raw tables (independent of the model's own repair code). */
function invariantErrors(tables: Tables): string[] {
  const out: string[] = [];
  const { spaces = {}, pages = {}, blocks = {}, tableRows = {}, tableCols = {}, tableCells = {} } = tables;
  const roots = new Map<string, string>();
  for (const [id, s] of Object.entries(spaces)) {
    const root = String(s.rootPageId);
    if (!pages[root]) out.push(`space ${id}: root page ${root} missing`);
    else if (pages[root].parentBlockId !== '' || pages[root].spaceId !== id) out.push(`space ${id}: root page ${root} is not its root`);
    roots.set(root, id);
  }
  for (const [id, b] of Object.entries(blocks)) {
    if (!pages[String(b.pageId)]) out.push(`block ${id} belongs to no page`);
  }
  for (const [id, p] of Object.entries(pages)) {
    if (!spaces[String(p.spaceId)]) out.push(`page ${id}: space ${p.spaceId} missing`);
    if (p.parentBlockId === '') {
      if (!roots.has(id)) out.push(`page ${id} is loose (no owner block, not a space root)`);
      continue;
    }
    const owner = blocks[String(p.parentBlockId)];
    if (!owner || owner.type !== 'page' || owner.childPageId !== id) out.push(`page ${id}: owner block ${p.parentBlockId} doesn't own it`);
    else if (pages[String(owner.pageId)]?.spaceId !== p.spaceId) out.push(`page ${id}: owner block is in another space`);
    const owners = Object.values(blocks).filter((b) => b.type === 'page' && b.childPageId === id).length;
    if (owners !== 1) out.push(`page ${id} is owned by ${owners} page blocks`);
  }
  for (const [axis, rows] of [['tableRows', tableRows], ['tableCols', tableCols]] as const) {
    for (const [id, r] of Object.entries(rows)) {
      if (blocks[String(r.blockId)]?.type !== 'table') out.push(`${axis}/${id}: table block ${r.blockId} missing`);
    }
  }
  for (const [id, c] of Object.entries(tableCells)) {
    if (!tableRows[String(c.rowId)] || !tableCols[String(c.colId)] || blocks[String(c.blockId)]?.type !== 'table') out.push(`tableCells/${id} dangles`);
  }
  return out;
}

const trashed = (rows: Record<string, Record<string, unknown>> = {}) =>
  Object.keys(rows).filter((id) => Number(rows[id].trashedAt) > 0).sort();

/** Compares what the current code now holds with what the old release saved. */
function verify(what: string, want: Expected) {
  const label = `${want.tag} · ${what}`;
  const tables = store.getTables() as Tables;
  const problems: string[] = [];
  const diffs = tableDiffs(tables, want.tables);
  if (diffs.length) problems.push(`${diffs.length} cell(s) differ:`, ...diffs.slice(0, 25), ...(diffs.length > 25 ? ['…'] : []));
  problems.push(...invariantErrors(tables));
  if (M.treeNeedsRepair()) problems.push('treeNeedsRepair() says the tree is broken');
  for (const t of ['spaces', 'blocks'] as const) {
    const g = trashed(tables[t]).join();
    const w = trashed(want.tables[t]).join();
    if (g !== w) problems.push(`trashed ${t} differ: ${w} became ${g}`);
  }
  if (show(M.liveSpaceIds()) !== show(want.liveSpaces)) problems.push(`live spaces ${show(want.liveSpaces)} became ${show(M.liveSpaceIds())}`);
  for (const [id, p] of Object.entries(want.pages)) {
    const got = { title: M.getPage(id)?.title, alive: M.isPageAlive(id), path: M.pagePath(id), liveBlocks: M.liveBlockIds(id) };
    for (const k of ['title', 'alive', 'path', 'liveBlocks'] as const) {
      if (show(got[k]) !== show(p[k])) problems.push(`page "${p.title}" (${id}) ${k}: ${show(p[k])} became ${show(got[k])}`);
    }
  }
  for (const [id, cells] of Object.entries(want.tableBlocks)) {
    if (show(M.tableText(id)) !== show(cells)) problems.push(`table ${id}: ${show(cells)} became ${show(M.tableText(id))}`);
  }
  if (problems.length) fail(`${label}\n    ${problems.join('\n    ')}`);
  else {
    const c = want.counts;
    console.log(`✓ ${label}: ${c.spaces} spaces, ${c.pages} pages, ${c.blocks} blocks, ${c.tableCells ?? 0} table cells – unchanged`);
  }
}

async function importFile(bytes: Uint8Array, mode: 'merge' | 'replace', what: string, want: Expected) {
  const parsed = parseBackup(readBackupFile(bytes));
  if (!parsed.ok) return fail(`${want.tag} · ${what}: the backup is refused: ${parsed.error}`);
  if (parsed.summary.skipped) fail(`${want.tag} · ${what}: ${parsed.summary.skipped} row(s) left out on import`);
  await importBackup(parsed.backup, mode);
  verify(what, want);
}

async function checkFixture(dir: string) {
  const read = (f: string) => readFileSync(join(dir, f), 'utf8');
  const want = JSON.parse(read('expected.json')) as Expected;

  // 1a. The saved notes, as that release left them. Releases before the rename to Notit saved into `notes-app` /
  //     `notes-app-local`; the app now uses other names and never reads, changes or deletes those.
  const dump = JSON.parse(read('indexeddb.json')) as IdbDump;
  const OLD_TO_NEW: Record<string, string> = { 'notes-app': persist.NOTES_DB, 'notes-app-local': persist.LOCAL_DB };
  const oldNames = Object.keys(dump).filter((n) => n in OLD_TO_NEW);
  if (oldNames.length) {
    reset();
    idb.load(dump);
    const p0 = await persist.startPersistence();
    seedFirstRun();
    await persist.saveNow();
    p0.destroy();
    const after = idb.dump();
    const spaces = Object.values(store.getTable('pages')).map((pg) => pg.title);
    const changed = oldNames.filter((n) => JSON.stringify(after[n]) !== JSON.stringify(dump[n]));
    if (Object.keys(store.getTable('spaces')).length !== 1 || want.liveSpaces.some((id) => store.hasRow('spaces', id))) {
      fail(`${want.tag} · old databases: expected an empty start (welcome space only), got pages ${show(spaces)}`);
    } else if (changed.length) fail(`${want.tag} · old databases: ${changed.join(', ')} changed by the app`);
    else console.log(`✓ ${want.tag} · saved notes (IndexedDB ${oldNames.join(', ')}): not read since the rename to Notit – the app starts empty and leaves them untouched`);
  }
  // 1b. The same content under the current database names opens like the app does at start.
  reset();
  idb.load(Object.fromEntries(Object.entries(dump).map(([n, db]) => [OLD_TO_NEW[n] ?? n, db])) as IdbDump);
  const p = await persist.startPersistence();
  seedFirstRun();
  M.ensureSpaceColors();
  M.repairTree();
  verify('saved notes (IndexedDB format, under the current names), opened at start', want);
  // …and what the current code writes back to IndexedDB still holds the same notes.
  await persist.saveNow();
  p.destroy();
  const saved = idb.dump()[persist.NOTES_DB]?.stores.m?.rows as { k: string; v: unknown }[] | undefined;
  const t = saved?.find((r) => r.k === 't')?.v;
  const v = saved?.find((r) => r.k === 'v')?.v;
  reset();
  store.setMergeableContent([t, v] as any);
  verify('saved notes, written back by this version', want);

  // 2. The backup file that release exported.
  reset();
  await importFile(new Uint8Array(readFileSync(join(dir, want.backupFile))), 'merge', `backup file (${want.backupFile}) imported`, want);

  // 3. Round trip: a backup exported now, imported again.
  const again = zipBackup(JSON.stringify(await createBackup(), null, 1));
  reset();
  await importFile(again, 'merge', 'backup round trip (export → import)', want);
  reset();
  seedFirstRun(); // a new device with its welcome space, restored with "Replace everything"
  await importFile(again, 'replace', 'backup round trip (export → replace)', want);

  // 4. The sync server's storage, merged in like sync does.
  const server = JSON.parse(read('server-sqlite.json')) as { table: string; schema: string; rows: Record<string, unknown>[] };
  const db = new DatabaseSync(':memory:');
  db.exec(server.schema);
  for (const row of server.rows) {
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO "${server.table}" (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(
      ...(Object.values(row) as (string | number | null)[]),
    );
  }
  const serverStore = createMergeableStore('server');
  const sp = createSqliteNodePersister(serverStore, db, server.table);
  await sp.load();
  await sp.destroy();
  db.close();
  reset();
  store.applyMergeableChanges(serverStore.getMergeableContent());
  M.repairTree(); // as sync.ts does after each exchange
  verify('sync server storage, synced to a device', want);
}

const dirs = existsSync(FIXTURES)
  ? readdirSync(FIXTURES, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  : [];
if (!dirs.length) fail(`no fixtures in ${FIXTURES}`);
for (const tag of dirs) {
  const dir = join(FIXTURES, tag);
  const missing = FILES.filter((f) => !existsSync(join(dir, f)));
  if (missing.length) {
    fail(`${tag}: fixture files missing: ${missing.join(', ')}`);
    continue;
  }
  try {
    await checkFixture(dir);
  } catch (e) {
    fail(`${tag}: ${(e as Error).stack ?? e}`);
  }
}

// Releases without fixtures (only where tags are known – CI checks out without them): a reminder, not a failure.
try {
  const tags = execFileSync('git', ['tag', '--list', 'v*'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    .split('\n')
    .filter(Boolean);
  const without = tags.filter((t) => !dirs.includes(t));
  if (without.length) console.log(`! no fixtures yet for ${without.join(', ')} – run: node scripts/olddata/generate.mjs`);
} catch {
  // no git here
}

console.log(
  fails
    ? `\n${fails} failed`
    : `\nAll ${dirs.length} released versions' notes open unchanged from their backups and the sync server; their IndexedDB storage is not read since the rename to Notit.`,
);
process.exit(fails ? 1 : 0);
