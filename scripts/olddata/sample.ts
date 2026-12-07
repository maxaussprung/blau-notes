/**
 * Runs INSIDE an extracted copy of a released version (started by generate.mjs with that version's own
 * scripts/model-test/register.mjs, so every `@/…` import below is that version's code). Writes the fixtures of
 * scripts/fixtures/versions/<tag>/:
 *
 *   indexeddb.json      what that version's persist.web.ts stored in IndexedDB (web + desktop app)
 *   backup.json|.zip    the file that version's "Export backup" writes
 *   server-sqlite.json  the same notes as the sync server stores them (TinyBase SQLite persister, one table)
 *   expected.json       what the notes are, read with that version's own code: every table, and per page its
 *                       live blocks in order, whether it is alive, and each table block's cells
 *
 * Only APIs that exist in every release since v0.1.0 are used; newer features are added when the version has them.
 * Everything is deterministic: a fixed clock and a seeded random source.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { installBrowserGlobals } from './fakeIndexedDb.ts';

const outDir = resolve(process.argv[2] ?? '');
const tag = process.argv[3] ?? '';
const commit = process.argv[4] ?? '';
if (!process.argv[2] || !tag) throw new Error('usage: sample.ts <outDir> <tag> <commit>');

// ---------- deterministic environment ----------
let seed = 0x5eed1234;
const rand = () => {
  // mulberry32
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
Math.random = rand;
Object.defineProperty(globalThis.crypto, 'getRandomValues', {
  configurable: true,
  value: <T extends ArrayBufferView>(a: T): T => {
    const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(rand() * 256);
    return a;
  },
});
const RealDate = Date;
let clock = RealDate.UTC(2026, 10, 30, 9, 0, 0); // 2026-11-30 09:00 UTC, before every release
const tick = () => (clock += 1);
class FixedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length) super(...(args as [number]));
    else super(tick());
  }
  static now() {
    return tick();
  }
}
globalThis.Date = FixedDate as DateConstructor;

const idb = installBrowserGlobals();

// ---------- that version's code ----------
const model = await import('@/data/model');
const backup = await import('@/data/backup');
const { store } = await import('@/data/store');
const persist = await import('@/data/persist.web');

const has = (rel: string) => existsSync(join(process.cwd(), rel));
const supportsCodeLang = has('src/lib/codeLangs.ts');

// Start like the app does on a new device: load (nothing there yet), welcome space, colours, repair.
const persister = await persist.startPersistence();
model.seedIfEmpty();
model.ensureSpaceColors();
model.repairTree();

const { addBlock, addSubpage, addTableBlock, createSpace, linkMarkdown, pageHref, setPageTitle, setSpaceColor, trashBlock, trashSpace, updateBlock } = model;
const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function fill(pageId: string, items: [string, string, Record<string, unknown>?][]): string[] {
  const ids: string[] = [];
  for (const [type, text, extra] of items) ids.push(addBlock(pageId, undefined, { type, text, ...(extra ?? {}) } as any));
  return ids;
}

// Space "Work": every block type and inline format.
const work = createSpace('Work');
setSpaceColor(work.spaceId, 'teal');
const plans = addSubpage(work.rootPageId, undefined, 'Plans');
const deep = addSubpage(plans.childPageId, undefined, 'Deep down');
fill(work.rootPageId, [
  ['h1', 'Projects'],
  ['h2', 'This week'],
  ['h3', 'Small print'],
  ['text', 'Plain, **bold**, *italic*, _also italic_, ~~struck~~, `code`, ***bold italic*** and a [web link](https://example.org/a?b=1&c=2).'],
  ['text', 'Bare https://example.com/x and <https://example.net> and an escaped \\*star\\*.'],
  ['text', 'Two lines:\nUmlaute äöü ß, emoji 🐦 and a tab\there.'],
  ['text', ''],
  ['bullet', 'Bullet'],
  ['bullet', 'Indented bullet', { indent: 1 }],
  ['bullet', 'Deeper bullet', { indent: 2 }],
  ['numbered', 'First'],
  ['numbered', 'Second'],
  ['numbered', 'Second, a', { indent: 1 }],
  ['todo', 'Checkbox done', { checked: true }],
  ['todo', 'Checkbox open', { checked: false }],
  ['task', 'To-do with a due date', { due: '2026-12-24' }],
  ['task', 'To-do done, no date', { checked: true }],
  ['quote', 'A quote with **bold** inside'],
  ['code', 'const x: number = 1;\nconsole.log(`x = ${x}`);', supportsCodeLang ? { lang: 'ts' } : {}],
  ['code', 'plain <code> & text'],
  ['divider', ''],
  ['image', '', { image: PNG_1PX, imageWidth: 0.5, imageAspect: 1 }],
]);
addTableBlock(work.rootPageId, undefined, [
  ['Name', '**Status**', 'Link'],
  ['Alpha', '~~done~~', '[site](https://example.org)'],
  ['Beta', '', 'a | pipe'],
], true);
addTableBlock(work.rootPageId, undefined, [['no', 'header'], ['2', '2']], false);
fill(work.rootPageId, [['text', `See ${linkMarkdown('Plans', pageHref(plans.childPageId))} and ${linkMarkdown('Deep down', pageHref(deep.childPageId))}.`]]);
fill(plans.childPageId, [
  ['text', 'Inside a sub-page'],
  ['task', 'Nested to-do', { due: '2027-01-15' }],
]);
fill(deep.childPageId, [['text', `Back to ${linkMarkdown('Work', pageHref(work.rootPageId))}`]]);

// Trash on the Work page: a block, a table, a sub-page (with its own content), and a block inside a sub-page.
const [gone] = fill(work.rootPageId, [['text', 'This block is in the Trash']]);
trashBlock(gone);
const goneTable = addTableBlock(work.rootPageId, undefined, [['trashed', 'table']], true);
trashBlock(goneTable);
const oldIdeas = addSubpage(work.rootPageId, undefined, 'Old ideas');
fill(oldIdeas.childPageId, [['text', 'Lives in a trashed page'], ['todo', 'Still here', { checked: true }]]);
trashBlock(oldIdeas.blockId);
const [goneNested] = fill(plans.childPageId, [['bullet', 'Trashed inside Plans']]);
trashBlock(goneNested);

// An edited block (updatedAt later than createdAt).
const [edited] = fill(work.rootPageId, [['text', 'first draft']]);
updateBlock(edited, { text: 'Edited **twice**', type: 'h2' });

// Space "Home": links into Work, a trashed to-do.
const home = createSpace('Home');
setSpaceColor(home.spaceId, 'pink');
const [homeTask] = fill(home.rootPageId, [
  ['text', `Plans live in ${linkMarkdown('Plans', pageHref(plans.childPageId))}; deep: ${linkMarkdown('Deep down', pageHref(deep.childPageId))}`],
  ['task', 'Trashed to-do'],
  ['todo', 'Water the plants'],
]).slice(1);
trashBlock(homeTask);
const recipes = addSubpage(home.rootPageId, undefined, 'Recipes');
fill(recipes.childPageId, [['numbered', 'Flour'], ['numbered', 'Water']]);

// Space "Archive", trashed as a whole.
const archive = createSpace('Archive');
setSpaceColor(archive.spaceId, 'yellow');
const old = addSubpage(archive.rootPageId, undefined, 'Old notes');
fill(old.childPageId, [['text', 'Archived text']]);
fill(archive.rootPageId, [['quote', 'Archived quote']]);
trashSpace(archive.spaceId);

// The welcome space renamed (a page title edit).
const welcomeSpace = store.getRowIds('spaces').find((id) => ![work.spaceId, home.spaceId, archive.spaceId].includes(id))!;
setPageTitle(String(store.getCell('spaces', welcomeSpace, 'rootPageId')), 'My Space (renamed)');

// A leftover from versions before v0.1.0 that kept feedback in the app – every release carries such rows along.
store.setRow('feedback', 'legacyFeedback01', {
  title: 'Old feedback', body: 'Kept from an early version', kind: 'idea', status: 'new', context: '', createdAt: clock, updatedAt: clock,
});

// ---------- write the fixtures ----------
await persist.saveNow();
mkdirSync(outDir, { recursive: true });
const write = (name: string, data: string | Uint8Array) => writeFileSync(join(outDir, name), data);
const json = (v: unknown) => JSON.stringify(v, null, 1) + '\n';

write('indexeddb.json', json(idb.dump()));

const exports = ((globalThis as any).__olddataExports ??= []) as { data: string | Uint8Array; name: string }[];
await backup.exportBackup();
const exported = exports[exports.length - 1];
if (!exported) throw new Error('exportBackup() wrote nothing');
const backupFile = typeof exported.data === 'string' ? 'backup.json' : 'backup.zip';
write(backupFile, exported.data);

// The sync server keeps the same mergeable content, one SQLite table per user (server/index.mjs).
const { createMergeableStore } = await import('tinybase');
const { createSqliteNodePersister } = await import('tinybase/persisters/persister-sqlite-node');
const { DatabaseSync } = await import('node:sqlite');
const db = new DatabaseSync(':memory:');
const serverStore = createMergeableStore('server');
serverStore.setMergeableContent(store.getMergeableContent());
const serverPersister = createSqliteNodePersister(serverStore, db, 'notes_owner');
await serverPersister.save();
const schema = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notes_owner'").get() as { sql: string }).sql;
write('server-sqlite.json', json({ table: 'notes_owner', schema, rows: db.prepare('SELECT * FROM notes_owner').all() }));
await serverPersister.destroy();
db.close();

// What the notes ARE, as this version reads them.
const tables = store.getTables();
const pages: Record<string, { title: string; spaceId: string; alive: boolean; path: string[]; liveBlocks: string[] }> = {};
for (const id of store.getRowIds('pages')) {
  pages[id] = {
    title: String(store.getCell('pages', id, 'title') ?? ''),
    spaceId: String(store.getCell('pages', id, 'spaceId') ?? ''),
    alive: model.isPageAlive(id),
    path: model.pagePath(id),
    liveBlocks: model.liveBlockIds(id),
  };
}
const tableBlocks: Record<string, string[][]> = {};
for (const id of store.getRowIds('blocks')) {
  if (store.getCell('blocks', id, 'type') === 'table') tableBlocks[id] = model.tableText(id);
}
write(
  'expected.json',
  json({
    tag,
    commit,
    backupFile,
    backupFileName: exported.name,
    counts: Object.fromEntries(Object.entries(tables).map(([t, rows]) => [t, Object.keys(rows).length])),
    liveSpaces: model.liveSpaceIds(),
    pages,
    tableBlocks,
    tables,
  }),
);

persister.destroy();
console.log(`${tag}: wrote ${outDir}`);
process.exit(0);
