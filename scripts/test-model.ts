/**
 * Data-model checks: regression assertions for bugs found by fuzzing, then a seeded fuzz run that applies random
 * operations (editing, trash, moves, paste, tables, backups, simulated sync merges) and checks the tree invariants
 * after every step.
 *
 *   npm run test:model                 # assertions + seeds 1–5 × 3000 steps
 *   npm run test:model -- 10000 7      # assertions + seed 7 × 10000 steps
 *   npm run test:model -- 500 1,2      # assertions + seeds 1 and 2 × 500 steps (the mutation run uses this)
 *
 * Runs the app's TypeScript through scripts/model-test/register.mjs (transpile, `@/` paths, native stubs).
 */
import { createMergeableStore } from 'tinybase';
import { createBackup, importBackup, parseBackup } from '@/data/backup';
import * as M from '@/data/model';
import { store } from '@/data/store';
import { liveRepair } from '@/data/sync';
import { blocksToHtml, blocksToMarkdown, readBlocks, writeBlocks } from '@/editor/clipboard';
import { typedFenceLang } from '@/lib/codeLangs';
import * as E from '@/editor/editor';
import { splitOnInput } from '@/editor/keys';
import * as D from '@/lib/dueDate';
import { looksLikeMarkdownTable, parseMarkdownTable } from '@/lib/markdownTable';
import { parseMarkdown } from '@/lib/pasteMarkdown';
import { treeDropAt, type TreeRow } from '@/lib/treeDrop';
import { blockDropAt } from '@/lib/blockDrop';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails++;
    console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`);
  } else console.log(`✓ ${name}`);
};
const ok = (name: string, cond: boolean, detail?: unknown) => eq(name + (cond || detail === undefined ? '' : ` (${JSON.stringify(detail)})`), cond, true);

const cell = (t: string, id: string, c: string) => store.getCell(t, id, c) as any;
const texts = (pageId: string) => M.liveBlockIds(pageId).map((id) => cell('blocks', id, 'text'));
const orders = (pageId: string) => M.liveBlockIds(pageId).map((id) => cell('blocks', id, 'order'));
const unique = (a: unknown[]) => new Set(a).size === a.length;

/** Apply edits made on a copy of the store (another device), like a sync would. */
function otherDevice(edit: (other: ReturnType<typeof createMergeableStore>) => void) {
  const other = createMergeableStore();
  other.setMergeableContent(store.getMergeableContent());
  edit(other);
  store.applyMergeableChanges(other.getMergeableContent());
}

/** Rows that differ between a JSON snapshot of the tables and now (cell order ignored). */
function tablesDiff(before: string): unknown[] {
  const was = JSON.parse(before) as Record<string, Record<string, Record<string, unknown>>>;
  const now = store.getTables() as Record<string, Record<string, Record<string, unknown>>>;
  const norm = (r: Record<string, unknown> | undefined) => JSON.stringify(r && Object.entries(r).sort());
  return Object.keys({ ...was, ...now }).flatMap((t) =>
    Object.keys({ ...was[t], ...now[t] })
      .filter((id) => norm(was[t]?.[id]) !== norm(now[t]?.[id]))
      .map((id) => [t, id, was[t]?.[id], now[t]?.[id]]));
}

// ---------- invariants ----------

/** Problems with the tree; [] when everything holds. */
function invariants(): string[] {
  const out: string[] = [];
  const ids = (t: string) => store.getRowIds(t);
  const pages = new Set(ids('pages'));
  const blocks = ids('blocks');
  const roots = new Map(ids('spaces').map((s) => [cell('spaces', s, 'rootPageId'), s]));
  const owners = new Map<string, string[]>();
  for (const b of blocks) {
    const type = cell('blocks', b, 'type');
    if (!pages.has(cell('blocks', b, 'pageId'))) out.push(`block-orphan ${b}`);
    const ind = cell('blocks', b, 'indent');
    if (!(Number.isInteger(ind) && ind >= 0 && ind <= M.MAX_INDENT)) out.push(`indent-range ${b} ${ind}`);
    const o = cell('blocks', b, 'order');
    if (typeof o !== 'number' || !Number.isFinite(o)) out.push(`order-nonfinite ${b}`);
    const ch = cell('blocks', b, 'childPageId');
    if (type === 'page' && (!ch || !pages.has(ch))) out.push(`pageblock-no-page ${b}`);
    if (type !== 'page' && ch) out.push(`nonpage-with-child ${b}`);
    if (ch) owners.set(ch, [...(owners.get(ch) ?? []), b]);
    const due = cell('blocks', b, 'due');
    if (due && (type !== 'task' || !D.isDateKey(due))) out.push(`bad-due ${b} ${type} ${due}`);
    const lang = cell('blocks', b, 'lang');
    if (lang !== undefined && (typeof lang !== 'string' || (lang && type !== 'code'))) out.push(`bad-lang ${b} ${type} ${lang}`);
  }
  for (const [r, s] of roots) {
    if (!pages.has(r)) out.push(`space-no-root ${s}`);
    else if (cell('pages', r, 'parentBlockId')) out.push(`space-root-has-parent ${s}`);
  }
  for (const p of pages) {
    const parent = cell('pages', p, 'parentBlockId');
    if (!parent) {
      if (!roots.has(p)) out.push(`loose-root-page ${p}`);
    } else {
      if ((owners.get(p) ?? []).length !== 1) out.push(`page-owner-count ${p} ${(owners.get(p) ?? []).length}`);
      if (cell('blocks', parent, 'childPageId') !== p) out.push(`page-parent-mismatch ${p}`);
    }
    const path = M.pagePath(p);
    if (!roots.has(path[0])) out.push(`page-not-in-tree ${p}`);
    else if (cell('pages', p, 'spaceId') !== roots.get(path[0])) out.push(`page-space-mismatch ${p}`);
  }
  const byPage = new Map<string, number[]>();
  for (const b of blocks) {
    if (cell('blocks', b, 'trashedAt')) continue;
    const p = cell('blocks', b, 'pageId');
    byPage.set(p, [...(byPage.get(p) ?? []), cell('blocks', b, 'order')]);
  }
  for (const [p, os] of byPage) if (!unique(os)) out.push(`order-collision ${p}`);
  for (const p of pages) {
    const fromIndex = M.liveBlockIds(p).join();
    const fromStore = blocks
      .filter((x) => cell('blocks', x, 'pageId') === p && !cell('blocks', x, 'trashedAt'))
      .sort((x, y) => cell('blocks', x, 'order') - cell('blocks', y, 'order') || (x < y ? -1 : 1))
      .join();
    if (fromIndex !== fromStore) out.push(`index-store-order-disagree ${p}`);
  }
  const tableBlocks = new Set(blocks.filter((b) => cell('blocks', b, 'type') === 'table'));
  for (const t of tableBlocks) {
    if (!M.tableAxis(t, 'tableRows').length || !M.tableAxis(t, 'tableCols').length) out.push(`table-empty-axis ${t}`);
  }
  for (const c of ids('tableCells')) {
    const r = cell('tableCells', c, 'rowId');
    const col = cell('tableCells', c, 'colId');
    if (!store.hasRow('tableRows', r) || !store.hasRow('tableCols', col)) out.push(`cell-orphan ${c}`);
  }
  // Every live page is reachable in the tree; "Move to…" lists exactly the live pages.
  for (const p of pages) {
    if (M.isPageAlive(p) && !M.pagePath(p).every((x) => M.isPageAlive(x))) out.push(`alive-under-dead ${p}`);
  }
  return out;
}

// ---------- regression assertions ----------

async function assertions() {
  const { rootPageId: P } = M.createSpace('t');

  // #1 restoring a block whose order was taken meanwhile
  {
    const a = M.addBlock(P, undefined, { text: 'A' });
    const b = M.addBlock(P, a, { text: 'B' });
    M.addBlock(P, b, { text: 'C' });
    M.trashBlock(b);
    const n = M.addBlock(P, a, { text: 'N' });
    M.restoreBlock(b);
    eq('restore picks a free order', texts(P), ['A', 'N', 'B', 'C']);
    ok('restore: orders unique', unique(orders(P)));
    M.moveBlock(n, 1);
    eq('moveBlock after restore', texts(P), ['A', 'B', 'N', 'C']);
  }
  // ties (e.g. two devices inserting at the same spot): same order everywhere, moves still work
  {
    const { rootPageId: Q } = M.createSpace('ties');
    const [x, y, z] = ['x', 'y', 'z'].map((t) => M.addBlock(Q, undefined, { text: t }));
    store.setCell('blocks', y, 'order', cell('blocks', z, 'order'));
    const fromStore = [x, y, z].sort((a, b) => cell('blocks', a, 'order') - cell('blocks', b, 'order') || (a < b ? -1 : 1));
    eq('ties: index order = store order (by id)', M.liveBlockIds(Q), fromStore);
    const before = texts(Q);
    M.moveBlock(M.liveBlockIds(Q)[2], -1);
    eq('ties: moveBlock swaps tied blocks', texts(Q), [before[0], before[2], before[1]]);
    ok('ties: orders unique after move', unique(orders(Q)));
  }
  // #2 many Enters at the same spot
  {
    const { rootPageId: Q } = M.createSpace('q');
    const a = M.addBlock(Q, undefined, { text: 'item0', type: 'bullet' });
    M.addBlock(Q, a, { text: 'bottom' });
    let cur = a;
    for (let i = 0; i < 200; i++) {
      cur = E.splitLines(cur, `item${i}\n`)!.id;
      M.updateBlock(cur, { text: `item${i + 1}` });
    }
    ok('200 Enters: orders unique', unique(orders(Q)));
    eq('200 Enters: in order', texts(Q), [...Array.from({ length: 201 }, (_, i) => `item${i}`), 'bottom']);
    const g = M.liveBlockIds(Q).slice(5, 8);
    for (let i = 0; i < 80; i++) M.moveGroup([M.liveBlockIds(Q)[100]], M.liveBlockIds(Q)[1]);
    ok('80 moveGroups to the same spot: orders unique', unique(orders(Q)));
    M.moveGroup(g, M.liveBlockIds(Q)[0]);
    eq('moveGroup to top', texts(Q).slice(0, 3), g.map((id) => cell('blocks', id, 'text')));
  }
  // Move up / down (⌘/Ctrl+Shift+↑/↓) past a block with indented children: never between a block and its children.
  {
    const { rootPageId: Q } = M.createSpace('moves');
    const shape = () => M.liveBlockIds(Q).map((id) => `${cell('blocks', id, 'text')}${cell('blocks', id, 'indent') ? `:${cell('blocks', id, 'indent')}` : ''}`);
    const add = (text: string, indent = 0) => M.addBlock(Q, M.liveBlockIds(Q).at(-1), { text, indent });
    const a = add('A');
    const b = add('B');
    add('B1', 1);
    eq('move down past a block with children: after its children', [E.moveBlocksBy([a], 1), shape()], [true, ['B', 'B1:1', 'A']]);
    eq('move down at the bottom: false', [E.moveBlocksBy([a], 1), shape()], [false, ['B', 'B1:1', 'A']]);
    eq('move up past a block with children: before the block', [E.moveBlocksBy([a], -1), shape()], [true, ['A', 'B', 'B1:1']]);
    eq('move up at the top: false', E.moveBlocksBy([a], -1), false);
    eq('move down again', [E.moveBlocksBy([a], 1), shape()], [true, ['B', 'B1:1', 'A']]);
    eq('move a block with children down: they come along', [E.moveBlocksBy([b], 1), shape()], [true, ['A', 'B', 'B1:1']]);
    const c = add('C');
    add('C1', 1);
    add('C1a', 2);
    eq('move up past a nested group: before its top block', [E.moveBlocksBy([c], -1), shape()], [true, ['A', 'C', 'C1:1', 'C1a:2', 'B', 'B1:1']]);
    eq('move down past a nested group', [E.moveBlocksBy([a], 1), shape()], [true, ['C', 'C1:1', 'C1a:2', 'A', 'B', 'B1:1']]);
    const c1 = M.liveBlockIds(Q)[1];
    eq('a child stays among its siblings: up at the first child leaves the parent', [E.moveBlocksBy([c1], -1), shape()], [true, ['C1', 'C1a:1', 'C', 'A', 'B', 'B1:1']]);
    const two = M.liveBlockIds(Q).slice(3, 5); // A, B (+B1)
    eq('a selection moves up past a group', [E.moveBlocksBy(two, -1), shape()], [true, ['C1', 'C1a:1', 'A', 'B', 'B1:1', 'C']]);
  }
  // #3 table rows inserted repeatedly after row 0
  {
    const t = M.addTableBlock(P, undefined, [['r0'], ['last']]);
    let after = M.tableAxis(t, 'tableRows')[0];
    const created: string[] = [];
    for (let i = 0; i < 100; i++) created.push((after = M.insertTableAxis(t, 'tableRows', after)));
    const rows = M.tableAxis(t, 'tableRows');
    eq('table: 100 rows inserted below each other stay in order', rows, [rows[0], ...created, rows[rows.length - 1]]);
    eq('table: "last" stays last', M.getCellText(rows[rows.length - 1], M.tableAxis(t, 'tableCols')[0]), 'last');
  }
  // #4 paste can't exceed the max indent
  {
    const b = M.addBlock(P, undefined, { text: '', indent: 6 });
    M.insertPasted(b, '', '', parseMarkdown('            - deep\n- x') as M.PasteBlock[]);
    eq('insertPasted: first block clamped to MAX_INDENT', M.getBlock(b)!.indent, M.MAX_INDENT);
  }
  // #5 / #6 backups
  {
    const r = parseBackup('{"app":"simple-notes","format":1,"tables":null}');
    ok('parseBackup: tables null → clear error', !r.ok && /damaged/.test(r.error), r);
    ok('parseBackup: null', !parseBackup('null').ok);
    ok('parseBackup: array tables', !parseBackup('{"app":"simple-notes","format":1,"tables":[]}').ok);
    ok('parseBackup: format -5 rejected', !parseBackup('{"app":"simple-notes","format":-5,"tables":{}}').ok);
    ok('parseBackup: format 1.5 rejected', !parseBackup('{"app":"simple-notes","format":1.5,"tables":{}}').ok);
    ok('parseBackup: newer format', !parseBackup('{"app":"simple-notes","format":99,"tables":{}}').ok);
    ok('parseBackup: missing tables', !parseBackup('{"app":"simple-notes","format":1}').ok);
    ok('parseBackup: tables [] refused', !parseBackup('{"app":"simple-notes","format":1,"tables":[]}').ok);
    ok('parseBackup: tables {} refused (replace would wipe everything)', !parseBackup('{"app":"simple-notes","format":1,"tables":{}}').ok);
    ok('parseBackup: only a space without root page refused', !parseBackup('{"app":"simple-notes","format":1,"tables":{"spaces":{"s":{"rootPageId":"x"}}}}').ok);
    const dirty = parseBackup(JSON.stringify({
      app: 'blau-notes', format: 1, tables: {
        spaces: { s: { rootPageId: 'r', order: 1, trashedAt: 0 }, s2: { rootPageId: 'nope' } },
        pages: { r: { spaceId: 's', parentBlockId: '', title: 'Root' } },
        blocks: {
          ok: { pageId: 'r', type: 'text', text: 'keep [L](page:r)', order: 'abc', indent: 99, due: '2026-02-31' },
          lost: { pageId: 'nope', type: 'text', text: 'x', order: 1 },
          pg: { pageId: 'r', type: 'page', childPageId: 'zz', order: 2 },
          weird: { pageId: 'r', type: 'blink', text: 'y', order: 3 },
          bad: { pageId: 'r', text: { nested: 1 } },
        },
        tableRows: { tr: { blockId: 'gone', order: 1 } },
      },
    }));
    ok('parseBackup: damaged rows repaired or skipped', dirty.ok);
    if (dirty.ok) {
      const bl = dirty.backup.tables.blocks!;
      eq('parseBackup: skipped count', dirty.summary.skipped, 4); // s2, lost, bad, tr
      eq('parseBackup: repaired block', [bl.ok.order, bl.ok.indent, bl.ok.due, bl.ok.text], [0, 6, '', 'keep [L](page:r)']);
      eq('parseBackup: page block without page → text', [bl.pg.type, bl.pg.childPageId], ['text', '']);
      eq('parseBackup: unknown type → text', bl.weird.type, 'text');
      // replace-import it (into a scratch copy of the current data) and check the result is a proper tree
      const saved = store.getMergeableContent();
      dirty.backup.tables.pages!.orphanPage = { spaceId: 'nowhere', parentBlockId: '', title: 'loose' };
      dirty.backup.tables.pages!.child = { spaceId: 's', parentBlockId: 'missingBlock', title: 'child' };
      dirty.backup.tables.blocks!.inChild = { pageId: 'child', type: 'text', text: 'kept', order: 1, indent: 0 };
      await importBackup(dirty.backup, 'replace');
      eq('replace import of a damaged backup: invariants', invariants(), []);
      eq('replace import: one space, with its root page', M.liveSpaceIds().map((id) => cell('spaces', id, 'rootPageId')), ['r']);
      ok('replace import: orphan pages re-homed', M.isPageAlive('orphanPage') && M.isPageAlive('child') && texts('child')[0] === 'kept');
      store.setMergeableContent(saved);
    }
  }
  // #7 merge: two devices turned the same block into a sub-page
  {
    const { rootPageId: R } = M.createSpace('m');
    const blk = M.addBlock(R, undefined, { text: 'x' });
    const snap = await createBackup();
    const c2 = 'C2page0000000000000';
    const later = Date.now() + 5000;
    snap.tables.pages![c2] = { spaceId: M.spaceOf(R)!, parentBlockId: blk, title: 'two', createdAt: later, updatedAt: later };
    snap.tables.blocks![blk] = { ...snap.tables.blocks![blk], type: 'page', childPageId: c2, updatedAt: later };
    const c1 = M.convertToSubpage(blk, 'one');
    M.addBlock(c1, undefined, { text: 'content on device 1' });
    await importBackup(JSON.parse(JSON.stringify(snap)), 'merge');
    ok('merge import: both sub-pages alive', M.isPageAlive(c1) && M.isPageAlive(c2));
    const owner = cell('pages', c1, 'parentBlockId');
    eq('merge import: device 1 page re-homed after the block', [cell('blocks', owner, 'childPageId'), M.liveBlockIds(R).indexOf(owner)], [c1, 1]);
    eq('merge import: content kept', texts(c1), ['content on device 1']);
    eq('merge import: invariants', invariants(), []);
  }
  // #7 the same through a sync merge, plus a duplicate re-home converging
  {
    const { rootPageId: R } = M.createSpace('sync');
    const blk = M.addBlock(R, undefined, { text: 'x' });
    let c2 = '';
    otherDevice((other) => {
      c2 = 'C2sync000000000000';
      other.setRow('pages', c2, { spaceId: M.spaceOf(R)!, parentBlockId: blk, title: 'two', createdAt: 1, updatedAt: 1 });
      other.setPartialRow('blocks', blk, { type: 'page', childPageId: c2 });
    });
    // device 1 converted earlier (its cells are older than device 2's) – simulate by converting before applying
    const c1 = 'C1sync000000000000';
    store.setRow('pages', c1, { spaceId: M.spaceOf(R)!, parentBlockId: blk, title: 'one', createdAt: 1, updatedAt: 1 });
    M.addBlock(c1, undefined, { text: 'kept' });
    ok('sync: orphan hidden before repair (needs back-pointer)', !M.isPageAlive(c1) && !M.allPages().some((p) => p.id === c1));
    ok('sync: repair fixes something', M.repairTree() > 0);
    ok('sync: orphan re-homed', M.isPageAlive(c1) && M.isPageAlive(c2));
    eq('sync: repair is idempotent', M.repairTree(), 0);
    eq('sync: invariants', invariants(), []);
  }
  // sync: a page block on one device, the page deleted forever on the other; blocks in a deleted page
  {
    const { rootPageId: R } = M.createSpace('gone');
    const sub = M.addSubpage(R, undefined, 'sub');
    const inner = M.addBlock(sub.childPageId, undefined, { text: 'written offline' });
    otherDevice((other) => {
      other.delRow('pages', sub.childPageId);
      other.delRow('blocks', inner);
    });
    M.addBlock(R, undefined, { text: 'unrelated' });
    M.repairTree();
    eq('sync: page block whose page vanished → text', M.getBlock(sub.blockId)?.type, 'text');
    const { rootPageId: R2 } = M.createSpace('gone2');
    const sub2 = M.addSubpage(R2, undefined, 'sub2');
    otherDevice((other) => other.delRow('pages', sub2.childPageId));
    const orphan = M.addBlock(sub2.childPageId, undefined, { text: 'orphan' });
    store.delRow('pages', sub2.childPageId);
    M.repairTree();
    ok('sync: blocks of a vanished page are recovered', M.isPageAlive(M.getBlock(orphan)!.pageId), M.getBlock(orphan));
    eq('sync: invariants after recovery', invariants(), []);
  }
  // The link picker colours each found page by its space: searchPages says which space a page lives in.
  {
    const a = M.createSpace('Pickspace A');
    const b = M.createSpace('Pickspace B');
    const { childPageId: pa } = M.addSubpage(a.rootPageId, undefined, 'Pickfind alpha');
    const { childPageId: pb } = M.addSubpage(b.rootPageId, undefined, 'Pickfind beta');
    const found = M.searchPages('Pickfind');
    eq('searchPages: each page with its space', found.map((p) => [p.id, p.spaceId]), [[pa, a.spaceId], [pb, b.spaceId]]);
  }
  // Live sync: a remote merge orphans a sub-page mid-session → the debounced check repairs it; two devices
  // repairing the same merge at once converge (same rows), so nothing is left to fix after they sync.
  {
    const { rootPageId: R } = M.createSpace('live');
    const blk = M.addBlock(R, undefined, { text: 'x' });
    eq('live: intact tree needs no repair', M.treeNeedsRepair(), false);
    const c1 = 'C1live000000000000';
    store.setRow('pages', c1, { spaceId: M.spaceOf(R)!, parentBlockId: blk, title: 'one', createdAt: 1, updatedAt: 1 });
    M.addBlock(c1, undefined, { text: 'kept' });
    otherDevice((other) => {
      other.setRow('pages', 'C2live000000000000', { spaceId: M.spaceOf(R)!, parentBlockId: blk, title: 'two', createdAt: 1, updatedAt: 1 });
      other.setPartialRow('blocks', blk, { type: 'page', childPageId: 'C2live000000000000' });
    });
    ok('live: orphan detected', M.treeNeedsRepair() && !M.isPageAlive(c1));

    const broken = store.getMergeableContent();
    M.repairTree();
    const deviceA = store.getMergeableContent();
    store.setMergeableContent(broken);
    ok('live: second device starts from the same broken state', M.treeNeedsRepair());
    M.repairTree();
    const deviceB = store.getMergeableContent();
    const merged = (first: typeof broken, second: typeof broken) => {
      const s = createMergeableStore();
      s.setMergeableContent(first);
      s.applyMergeableChanges(second);
      return s;
    };
    const ab = merged(deviceA, deviceB);
    const ba = merged(deviceB, deviceA);
    eq('live: concurrent repairs merge to the same tables', JSON.stringify(ab.getTables()) === JSON.stringify(ba.getTables()), true);
    store.setMergeableContent(ab.getMergeableContent());
    const owners = store.getRowIds('blocks').filter((b) => cell('blocks', b, 'childPageId') === c1);
    eq('live: one owner block after both repairs', owners.length, 1);
    eq('live: nothing left to repair after merging both repairs', [M.treeNeedsRepair(), M.repairTree()], [false, 0]);
    eq('live: invariants after concurrent repairs', invariants(), []);

    // The scheduler: debounced, only writes when something is broken.
    const blk2 = M.addBlock(R, undefined, { text: 'y' });
    const c3 = 'C3live000000000000';
    store.setRow('pages', c3, { spaceId: M.spaceOf(R)!, parentBlockId: blk2, title: 'three', createdAt: 1, updatedAt: 1 });
    otherDevice((other) => other.setPartialRow('blocks', blk2, { type: 'page', childPageId: 'C4live000000000000' }));
    otherDevice((other) => other.setRow('pages', 'C4live000000000000', { spaceId: M.spaceOf(R)!, parentBlockId: blk2, title: 'four', createdAt: 1, updatedAt: 1 }));
    let writes = 0;
    const listener = store.addDidFinishTransactionListener(() => {
      if (Object.keys(store.getTransactionChanges()[0]).length) writes++;
    });
    const live = liveRepair(30);
    live.schedule();
    await new Promise((r) => setTimeout(r, 10));
    live.schedule(); // another change arrived: the check moves on
    await new Promise((r) => setTimeout(r, 20));
    ok('live: not repaired while changes keep arriving', !M.isPageAlive(c3) && writes === 0);
    await new Promise((r) => setTimeout(r, 40));
    ok('live: repaired once changes settled', M.isPageAlive(c3) && writes === 1 && !M.treeNeedsRepair(), { writes });
    live.schedule();
    await new Promise((r) => setTimeout(r, 60));
    eq('live: intact tree → no write', writes, 1);
    live.stop();
    store.delListener(listener);
    eq('live: invariants', invariants(), []);
  }
  // #8 copied tables pasted as Markdown
  {
    const md = blocksToMarkdown([
      { type: 'text', text: 'intro', indent: 0 },
      { type: 'table', text: '', indent: 0, rows: [['h', 'k'], ['a\nb', 'C:\\dir'], ['x|y', 'z\\'], ['[P](page:abc)', '']], header: true },
    ]);
    eq('table copy → Markdown paste', parseMarkdown(md).find((b) => b.type === 'table')?.rows, [['h', 'k'], ['a\nb', 'C:\\dir'], ['x|y', 'z\\'], ['[P](page:abc)', '']]);
    eq('table: -|- separator', parseMarkdown('a | b\n-|-\n1 | 2').map((b) => b.type), ['table']);
    eq('table: escaped backslash before pipe', parseMarkdown('| a \\\\| b |\n|---|---|').find((b) => b.rows)?.rows, [['a \\', 'b']]);
    for (const [name, s] of [
      ['separator regex on long whitespace (paste)', 'a|b\n' + ' '.repeat(50000) + 'x'],
      ['separator regex on long whitespace (table)', 'a|b\n-' + ' '.repeat(50000) + 'x|'],
    ]) {
      const t0 = performance.now();
      parseMarkdown(s);
      looksLikeMarkdownTable(s);
      parseMarkdownTable(s);
      ok(`${name} is fast`, performance.now() - t0 < 50, Math.round(performance.now() - t0));
    }
  }
  // #9 fences with an info string
  {
    eq('fence with info string', parseMarkdown('```js title="x"\ncode\n```\n# after').map((b) => [b.type, b.text]), [['code', 'code'], ['h1', 'after']]);
    eq('~~~ fence', parseMarkdown('~~~\na\n```\n~~~\nb').map((b) => [b.type, b.text]), [['code', 'a\n```'], ['text', 'b']]);
    eq('closing fence must be bare', parseMarkdown('```\na\n```js\n```').map((b) => b.text), ['a\n```js']);
  }
  // #10 copy → paste round trips
  {
    const code = blocksToMarkdown([{ type: 'code', text: 'a\n```\nb', indent: 0 }]);
    eq('code containing ``` round-trips', parseMarkdown(code).map((b) => [b.type, b.text]), [['code', 'a\n```\nb']]);
    const task = blocksToMarkdown([{ type: 'task', text: 'pay [bill](page:p1)', indent: 1, due: '2026-12-08', checked: false }]);
    eq('copied to-do as Markdown pastes as a checkbox with the due date in its text', parseMarkdown(task), [{ type: 'todo', text: 'pay [bill](page:p1) (due 2026-12-08)', indent: 1, checked: false }]);
    eq('checkbox stays a checkbox', parseMarkdown('- [x] done').map((b) => b.type), ['todo']);
    const ind = blocksToMarkdown([{ type: 'bullet', text: 'a', indent: 0 }, { type: 'code', text: 'x\n\n  y', indent: 1 }, { type: 'h2', text: 'h', indent: 1 }]);
    eq('indented code / heading keep indent', parseMarkdown(ind).map((b) => [b.type, b.text, b.indent]), [['bullet', 'a', 0], ['code', 'x\n\n  y', 1], ['h2', 'h', 1]]);
    // in-app clipboard (JSON) keeps due dates and links
    const { rootPageId: Q } = M.createSpace('clip');
    const t = M.addBlock(Q, undefined, { type: 'task', text: 'see [Q](page:' + Q + ')', due: '2026-12-08' });
    const clip = M.clipBlocks([t]);
    const data = new Map<string, string>();
    const dt = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '' } as unknown as DataTransfer;
    dt.setData('application/x-simple-notes-blocks', JSON.stringify({ v: 1, blocks: clip }));
    const read = readBlocks(dt)!;
    const r = M.pasteClipBlocks(Q, t, read, 0);
    eq('in-app paste keeps due date and page link', [M.getBlock(r.ids[0])!.due, M.getBlock(r.ids[0])!.text], ['2026-12-08', 'see [Q](page:' + Q + ')']);
    // Markdown paste of a to-do through insertPasted
    const e = M.addBlock(Q, undefined, { text: '' });
    M.insertPasted(e, '', '', parseMarkdown(task) as M.PasteBlock[]);
    eq('Markdown paste of a copied to-do gives a checkbox, text kept', [M.getBlock(e)!.type, M.getBlock(e)!.due, M.getBlock(e)!.text], ['todo', '', 'pay [bill](page:p1) (due 2026-12-08)']);
    eq('in-app paste keeps a to-do a to-do', M.getBlock(r.ids[0])!.type, 'task');
  }
  // #11 due dates
  {
    eq('isDateKey: real dates only', ['2026-02-31', '2026-13-01', '2026-00-10', '2028-02-29', '2026-12-01'].map(D.isDateKey), [false, false, false, true, true]);
    eq('describeDue: year 99', D.describeDue('0099-01-01'), 'Due Thursday 1 January 99');
    eq('dateKey(fromKey) round-trip for year 99', D.dateKey(D.fromKey('0099-01-01')), '0099-01-01');
  }
  // minor: to-do → text → to-do doesn't bring back the old due date
  {
    const t = M.addBlock(P, undefined, { type: 'task', text: 't', due: '2020-01-01' });
    M.updateBlock(t, { type: 'text' });
    E.applyShortcut(t, '', '() x');
    eq('due date dropped when a to-do changes type', [M.getBlock(t)!.type, M.getBlock(t)!.due], ['task', '']);
  }
  // minor: cut page pasted into its own sub-page is refused
  {
    const sp = M.addSubpage(P, undefined, 'outer');
    const inner = M.addSubpage(sp.childPageId, undefined, 'inner');
    const clip = M.clipBlocks([sp.blockId]);
    M.trashBlocks([sp.blockId]);
    const r = M.pasteClipBlocks(inner.childPageId, null, clip, 0);
    eq('cut page into own sub-page: refused, stays in Trash', [r.nested, r.ids.length, !!M.getBlock(sp.blockId)!.trashedAt], [1, 0, true]);
    M.restoreBlock(sp.blockId);
  }
  // minor: no moves into a trashed space
  {
    const s2 = M.createSpace('trashed');
    const b = M.addBlock(P, undefined, { text: 'mv' });
    M.trashSpace(s2.spaceId);
    M.moveBlockToPage(b, s2.rootPageId);
    ok('moveBlockToPage: trashed target rejected', M.getBlock(b)!.pageId === P);
    ok('moveBlocksToPage: trashed target rejected', !M.moveBlocksToPage([b], s2.rootPageId));
  }
  // #11 soft line breaks (Shift+Enter): kept in the block; Enter splits only where it's typed
  {
    const { rootPageId: Q } = M.createSpace('soft');
    const a = M.addBlock(Q, undefined, { type: 'bullet', text: 'one\ntwo' });
    const enter = (id: string, prev: string, value: string, caret: number) => E.splitLines(id, splitOnInput(prev, value, { caret })!);
    const f = enter(a, 'one\ntwo', 'one\ntwo\n', 8)!;
    eq('soft break: Enter at the end keeps it, new item below', [texts(Q), M.getBlock(f.id)?.type, f.caret], [['one\ntwo', ''], 'bullet', 0]);
    M.updateBlock(f.id, { text: 'x\ny' });
    enter(f.id, 'x\ny', 'x\n\ny', 2);
    eq('soft break: Enter right before it moves it to the new block', texts(Q), ['one\ntwo', 'x', '\ny']);
    const e = M.addBlock(Q, undefined, { type: 'bullet', text: '' });
    E.splitLines(e, splitOnInput('', '\n', { caret: 1 })!);
    eq('Enter on an empty item still ends the list', [M.getBlock(e)?.type, M.getBlock(e)?.text, M.liveBlockIds(Q).length], ['text', '', 4]);
    const types = ['text', 'h2', 'bullet', 'numbered', 'todo', 'quote'] as const;
    const blocks = types.map((type, i) => ({ type, text: `${type} a\n${type} b`, indent: i % 2, ...(type === 'todo' ? { checked: true } : {}) }));
    eq('soft break: Markdown copy → paste round-trips', parseMarkdown(blocksToMarkdown(blocks)), blocks);
    const task = { type: 'task' as const, text: 'pay\nrent', indent: 0, checked: false, due: '2026-12-08' };
    eq('soft break: copied to-do with a due date pastes as a checkbox, text kept', parseMarkdown(blocksToMarkdown([task])), [{ type: 'todo', text: 'pay\nrent (due 2026-12-08)', indent: 0, checked: false }]);
    eq('soft break: text keeps it in the store', M.getBlock(a)?.text, 'one\ntwo'); // the backup round trip below covers it too
  }
  // Enter at the very start of a to-do with a due date: the date stays with the text, not with the new empty to-do above
  {
    const { rootPageId: Q } = M.createSpace('due split');
    const dues = () => M.liveBlockIds(Q).map((id) => [cell('blocks', id, 'type'), cell('blocks', id, 'text'), cell('blocks', id, 'due') ?? '']);
    const a = M.addBlock(Q, undefined, { type: 'task', text: 'pay rent', due: '2026-12-08' });
    const f = E.splitLines(a, splitOnInput('pay rent', '\npay rent', { caret: 1 })!)!;
    eq('Enter at the start of a dated to-do: the date stays with the text', dues(), [['task', '', ''], ['task', 'pay rent', '2026-12-08']]);
    eq('Enter at the start of a dated to-do: caret at the start of the text', [f.id === M.liveBlockIds(Q)[1], f.caret], [true, 0]);
    E.splitLines(f.id, splitOnInput('pay rent', 'pay\n rent', { caret: 4 })!);
    eq('Enter in the middle of a dated to-do: the date stays on the first part', dues(), [['task', '', ''], ['task', 'pay', '2026-12-08'], ['task', ' rent', '']]);
    E.splitLines(f.id, splitOnInput('pay', 'pay\n', { caret: 4 })!);
    eq('Enter at the end of a dated to-do: the date stays, the new to-do has none', dues(), [['task', '', ''], ['task', 'pay', '2026-12-08'], ['task', '', ''], ['task', ' rent', '']]);
  }
  // Sidebar tree: movePage (drag a page onto another / between rows, or the keys)
  {
    const { rootPageId: R } = M.createSpace('tree');
    const t1 = M.addBlock(R, undefined, { text: 'one' });
    const A = M.addSubpage(R, undefined, 'A');
    const t2 = M.addBlock(R, undefined, { text: 'two' });
    const B = M.addSubpage(R, undefined, 'B');
    const C = M.addSubpage(R, undefined, 'C');
    const t3 = M.addBlock(R, undefined, { text: 'three' });
    const kids = (p: string) => M.childPages(p);
    const parentOf = (p: string) => cell('blocks', cell('pages', p, 'parentBlockId'), 'pageId');
    const snapshot = () => JSON.stringify(store.getTables());
    eq('tree: start', kids(R), [A.childPageId, B.childPageId, C.childPageId]);
    // onto: A becomes B's last sub-page
    const inB = M.addBlock(B.childPageId, undefined, { text: 'in B' });
    ok('onto: allowed', M.canMovePage(A.childPageId, B.childPageId));
    ok('onto: moved', M.movePage(A.childPageId, B.childPageId));
    eq('onto: A is under B', [kids(R), kids(B.childPageId)], [[B.childPageId, C.childPageId], [A.childPageId]]);
    eq('onto: appended at the end of B', M.liveBlockIds(B.childPageId), [inB, A.blockId]);
    eq('onto: the parent\'s other blocks keep their order', M.liveBlockIds(R), [t1, t2, B.blockId, C.blockId, t3]);
    eq('onto: same owner block, now in B', [cell('pages', A.childPageId, 'parentBlockId'), parentOf(A.childPageId)], [A.blockId, B.childPageId]);
    // out a level: right after its old parent
    ok('out a level', M.movePage(A.childPageId, R, { after: B.childPageId }));
    eq('out a level: between B and C', M.liveBlockIds(R), [t1, t2, B.blockId, A.blockId, C.blockId, t3]);
    // before / after siblings
    ok('before a sibling', M.movePage(A.childPageId, R, { before: B.childPageId }));
    eq('before a sibling: only the page block moved', M.liveBlockIds(R), [t1, t2, A.blockId, B.blockId, C.blockId, t3]);
    ok('after the last sibling', M.movePage(A.childPageId, R, { after: C.childPageId }));
    eq('after the last sibling: before the text after it', M.liveBlockIds(R), [t1, t2, B.blockId, C.blockId, A.blockId, t3]);
    // after a sibling with blocks indented under it: after those too, at the sibling's indent
    const under = M.addBlock(R, B.blockId, { text: 'under B', indent: 1 });
    ok('after a sibling with indented blocks', M.movePage(A.childPageId, R, { after: B.childPageId }));
    eq('after a sibling: its indented blocks stay with it', M.liveBlockIds(R), [t1, t2, B.blockId, under, A.blockId, C.blockId, t3]);
    eq('after a sibling: the sibling\'s indent', cell('blocks', A.blockId, 'indent'), 0);
    // refusals and no-ops change nothing
    const D = M.addSubpage(A.childPageId, undefined, 'D');
    M.trashBlock(C.blockId);
    const before = snapshot();
    ok('refused: onto itself', !M.movePage(A.childPageId, A.childPageId));
    ok('refused: into its own sub-page', !M.movePage(A.childPageId, D.childPageId));
    ok('refused: next to its own sub-page', !M.movePage(A.childPageId, A.childPageId, { before: D.childPageId }));
    ok('refused: the space\'s root page', !M.movePage(R, B.childPageId));
    ok('refused: a sibling that isn\'t under that parent', !M.movePage(B.childPageId, R, { before: D.childPageId }));
    ok('refused: next to itself', !M.movePage(A.childPageId, R, { before: A.childPageId }));
    ok('refused: onto a trashed page', !M.movePage(A.childPageId, C.childPageId));
    ok('refused: moving a trashed page', !M.movePage(C.childPageId, B.childPageId));
    ok('no-op: already right after B', !M.movePage(A.childPageId, R, { after: B.childPageId }));
    ok('no-op: onto its parent when already last', !M.movePage(D.childPageId, A.childPageId));
    ok('no-op: canMovePage agrees', !M.canMovePage(A.childPageId, R, { after: B.childPageId }));
    eq('refusals and no-ops write nothing', snapshot() === before, true);
    M.restoreBlock(C.blockId);
    // no room between the neighbours: the page is renumbered, the block still lands in place
    store.setCell('blocks', A.blockId, 'order', cell('blocks', under, 'order') + 1e-12);
    ok('no room: moved', M.movePage(D.childPageId, R, { after: B.childPageId }));
    eq('no room: right after B and its indented block', M.liveBlockIds(R).slice(2, 5), [B.blockId, under, D.blockId]);
    ok('orders unique after moves', unique(orders(R)));
    eq('tree moves: invariants hold', invariants(), []);
    eq('tree moves: nothing to repair', [M.treeNeedsRepair(), M.repairTree()], [false, 0]);
  }
  // Sidebar tree: where a drop lands (src/lib/treeDrop.ts)
  {
    // root, A (open: A1, A2 (open: A2a)), B (folded, has children), C
    const H = 20;
    const rowsOf = (spec: [string, number, boolean?, boolean?][]): TreeRow[] =>
      spec.map(([id, depth, open = false, hasChildren = false], i) => ({ id, depth, top: i * H, height: H, open, hasChildren }));
    const rows = rowsOf([['root', 0, true, true], ['A', 1, true, true], ['A1', 2], ['A2', 2, true, true], ['A2a', 3], ['B', 1, false, true], ['C', 1]]);
    const at = (i: number, f: number) => i * H + f * H;
    eq('drop: middle of a row is onto it', treeDropAt(rows, at(2, 0.5), 9), { kind: 'onto', pageId: 'A1' });
    eq('drop: the root row is always onto', treeDropAt(rows, at(0, 0.9), 9), { kind: 'onto', pageId: 'root' });
    eq('drop: above the first sub-page', treeDropAt(rows, at(1, 0.1), 9), { kind: 'between', parentId: 'root', before: 'A', depth: 1, lineY: 20 });
    eq('drop: under an unfolded page = its first sub-page', treeDropAt(rows, at(1, 0.9), 9), { kind: 'between', parentId: 'A', before: 'A1', depth: 2, lineY: 40 });
    eq('drop: between siblings', treeDropAt(rows, at(3, 0.1), 9), { kind: 'between', parentId: 'A', before: 'A2', depth: 2, lineY: 60 });
    // after A2a, where three levels end: the indent picks the level
    eq('drop: end of a group, pointer far right = deepest', treeDropAt(rows, at(4, 0.9), 9), { kind: 'between', parentId: 'A2', after: 'A2a', depth: 3, lineY: 100 });
    eq('drop: end of a group, one level out', treeDropAt(rows, at(4, 0.9), 2), { kind: 'between', parentId: 'A', after: 'A2', depth: 2, lineY: 100 });
    eq('drop: end of a group, out to the next row\'s level', treeDropAt(rows, at(5, 0.1), 0), { kind: 'between', parentId: 'root', before: 'B', depth: 1, lineY: 100 });
    eq('drop: under a folded page = before the next', treeDropAt(rows, at(5, 0.9), 9), { kind: 'between', parentId: 'root', before: 'C', depth: 1, lineY: 120 });
    eq('drop: below the last row', treeDropAt(rows, at(7, 0.5), 9), { kind: 'between', parentId: 'root', after: 'C', depth: 1, lineY: 140 });
    eq('drop: far below the rows', treeDropAt(rows, at(9, 0.5), 9), null);
    eq('drop: above the rows', treeDropAt(rows, -5, 9), null);
    eq('drop: only a folded root', treeDropAt(rowsOf([['root', 0, false, true]]), at(0, 0.9), 0), { kind: 'onto', pageId: 'root' });
    eq('drop: just below a lone root = onto it', treeDropAt(rowsOf([['root', 0]]), at(1, 0.5), 0), { kind: 'onto', pageId: 'root' });
  }
  // Editor: where dragged blocks land (src/lib/blockDrop.ts)
  {
    const boxes = [
      { id: 't', y: 0, h: 20, page: false },
      { id: 'p', y: 20, h: 40, page: true },
      { id: 'q', y: 60, h: 40, page: true },
    ];
    eq('block drop: middle of a sub-page block = into it', blockDropAt(boxes, 40), { kind: 'into', id: 'p' });
    eq('block drop: upper quarter of a sub-page block = before it', blockDropAt(boxes, 25), { kind: 'before', id: 'p' });
    eq('block drop: lower quarter = before the next block', blockDropAt(boxes, 55), { kind: 'before', id: 'q' });
    eq('block drop: middle of a text block = reorder', blockDropAt(boxes, 10), { kind: 'before', id: 'p' });
    eq('block drop: a page that refuses = reorder', blockDropAt(boxes, 40, (id) => id !== 'p'), { kind: 'before', id: 'q' });
    eq('block drop: below everything = end of the page', blockDropAt(boxes, 99), { kind: 'before', id: null });
    eq('block drop: lower edge of the last sub-page = end', blockDropAt(boxes, 95), { kind: 'before', id: null });
  }
  // A page dragged from the sidebar into a page: a text block with a link to it (insertPageLinkBlock)
  {
    const { rootPageId: R } = M.createSpace('link drop');
    const a = M.addBlock(R, undefined, { text: 'a' });
    const sub = M.addSubpage(R, undefined, 'Sub');
    const b = M.addBlock(R, undefined, { text: 'b' });
    const { rootPageId: far } = M.createSpace('Far away');
    const before = JSON.stringify(store.getTable('pages'));
    const mid = M.insertPageLinkBlock(R, b, sub.childPageId);
    eq('link drop: between blocks, a text block with just the link', [M.liveBlockIds(R), cell('blocks', mid, 'type'), cell('blocks', mid, 'text')],
      [[a, sub.blockId, mid, b], 'text', `[Sub](page:${sub.childPageId})`]);
    const top = M.insertPageLinkBlock(R, a, far);
    const end = M.insertPageLinkBlock(R, null, R);
    eq('link drop: at the top, a page in another space; at the end, the page itself', [M.liveBlockIds(R), texts(R)[0], texts(R)[5]],
      [[top, a, sub.blockId, mid, b, end], `[Far away](page:${far})`, `[link drop](page:${R})`]);
    eq('link drop: no page moves, no page is written', JSON.stringify(store.getTable('pages')) === before, true);
    M.setPageTitle(far, '');
    eq('link drop: an untitled page is linked as "Untitled"', cell('blocks', M.insertPageLinkBlock(far, null, far), 'text'), `[Untitled](page:${far})`);
    M.trashBlock(sub.blockId);
    eq('link drop: refused for a trashed page, a block not on the page, or a trashed target',
      [M.insertPageLinkBlock(sub.childPageId, null, R), M.insertPageLinkBlock(R, 'nope', far), M.insertPageLinkBlock(R, null, sub.childPageId)], ['', '', '']);
    M.restoreBlock(sub.blockId);
    eq('link drop: invariants hold', invariants(), []);
  }
  // code block languages (the `lang` cell): copy / paste, Markdown, HTML, turn into, Trash, backups (below)
  {
    const { rootPageId: Q } = M.createSpace('code');
    const c = M.addBlock(Q, undefined, { type: 'code', text: 'let a = 1;', lang: 'ts' });
    eq('getBlock reads the language', M.getBlock(c)!.lang, 'ts');
    const clip = M.clipBlocks([c]);
    eq('copied with its language', clip, [{ type: 'code', text: 'let a = 1;', indent: 0, checked: false, lang: 'ts' }]);
    eq('copied as Markdown: ```ts', blocksToMarkdown(clip), '```ts\nlet a = 1;\n```');
    eq('copied as HTML: class="language-ts"', blocksToHtml(clip), '<pre><code class="language-ts">let a = 1;</code></pre>');
    const data = new Map<string, string>();
    const dt = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '' } as unknown as DataTransfer;
    writeBlocks(dt, clip);
    const read = readBlocks(dt)!;
    eq('in-app clipboard keeps the language', read[0].lang, 'ts');
    const pasted = M.pasteClipBlocks(Q, c, read, 0).ids[0];
    eq('in-app paste keeps the language', [M.getBlock(pasted)!.type, M.getBlock(pasted)!.lang], ['code', 'ts']);
    data.set('application/x-simple-notes-blocks', JSON.stringify({ v: 1, blocks: [{ type: 'code', text: 'x', indent: 0, lang: '<script>' }, { type: 'text', text: 'y', indent: 0, lang: 'ts' }] }));
    eq('clipboard: unknown language or a language on another block type is dropped', readBlocks(dt)!.map((b) => b.lang ?? ''), ['', '']);
    const e = M.addBlock(Q, undefined, { text: '' });
    M.insertPasted(e, '', '', parseMarkdown('```java\nint x;\n```') as M.PasteBlock[]);
    eq('Markdown paste: ```java sets the language', [M.getBlock(e)!.type, M.getBlock(e)!.lang, M.getBlock(e)!.text], ['code', 'java', 'int x;']);
    const e2 = M.addBlock(Q, undefined, { text: '' });
    M.insertPasted(e2, 'pre', '', parseMarkdown('```html\n<p>\n```\nafter') as M.PasteBlock[]);
    eq('Markdown paste after text: the new code block has the language', M.liveBlockIds(Q).slice(-2).map((id) => [M.getBlock(id)!.type, M.getBlock(id)!.lang]), [['code', 'html'], ['text', '']]);
    M.updateBlock(pasted, { type: 'text' });
    eq('turning code into text drops the language', M.getBlock(pasted)!.lang, '');
    M.updateBlock(pasted, { type: 'code' });
    eq('turning it back does not bring the language back', M.getBlock(pasted)!.lang, '');
    const b = M.addBlock(Q, undefined, { type: 'code', text: 'x', lang: 'css' });
    E.backspaceAtStart(b);
    eq('Backspace at the start of a code block: text, no language', [M.getBlock(b)!.type, M.getBlock(b)!.lang], ['text', '']);
    M.trashBlock(c);
    M.restoreBlock(c);
    eq('Trash and restore keep the language', M.getBlock(c)!.lang, 'ts');
    eq('```ts then a space sets TypeScript; other words stay text', [typedFenceLang('ts '), typedFenceLang('java\n'), typedFenceLang('foo ')], ['ts', 'java', '']);
  }
  // backup round trip keeps everything (incl. page links)
  {
    const before = JSON.stringify(store.getTables());
    const parsed = parseBackup(JSON.stringify(await createBackup()));
    ok('backup round trip parses', parsed.ok);
    if (parsed.ok) {
      await importBackup(parsed.backup, 'replace');
      eq('backup round trip: same data', tablesDiff(before).slice(0, 3), []);
    }
  }
  eq('invariants after assertions', invariants(), []);
}

// ---------- fuzz ----------

async function fuzz(steps: number, seedArg: number): Promise<string[]> {
  store.delTables();
  let seed = seedArg;
  const rnd = () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ri = (n: number) => Math.floor(rnd() * n);
  const pick = <T,>(a: T[]): T | undefined => (a.length ? a[ri(a.length)] : undefined);
  const ids = (t: string) => store.getRowIds(t);
  const typ = (b: string) => cell('blocks', b, 'type');
  const MD = [
    '# a\n- b\n  - c\n    - d\n1. e\n> q\n```js x\ncode\n```\n---\n| a | b |\n|---|---|\n| 1 | 2 |',
    '- [ ] x (due 2026-12-08)\n- [x] y\n\t- z', '\r\n\r\n', '|||\n|-|-|', '| a |\n| --- |\n| x \\| y |', '```',
    '    - deep\n        - deeper\n            - x\n                - y\n                    - z\n                        - w\n                            - v',
    '![i](https://x/y.png)', 'plain', '', '[p](page:nowhere)',
  ];
  const randomText = () => {
    const chars = ['a', ' ', '\n', '|', '-', '#', '>', '`', '*', '[', ']', '(', ')', '\t', '1', '.', 'x', '\\', '!', ':', '\r'];
    let s = '';
    for (let i = ri(40); i > 0; i--) s += pick(chars);
    return rnd() < 0.5 ? pick(MD)! : s;
  };
  const livePages = () => ids('pages').filter((p) => M.isPageAlive(p));
  const anyPage = () => (rnd() < 0.85 ? pick(livePages()) : pick(ids('pages')));
  const anyBlock = (f: (b: string) => boolean = () => true) => pick(ids('blocks').filter(f));
  const liveBlock = (f: (b: string) => boolean = () => true) =>
    anyBlock((b) => !cell('blocks', b, 'trashedAt') && M.isPageAlive(cell('blocks', b, 'pageId')) && f(b));

  const OPS: [string, number, () => void][] = [
    ['addBlock', 10, () => { const p = anyPage(); if (p) M.addBlock(p, rnd() < 0.3 ? null : rnd() < 0.5 ? undefined : pick(M.liveBlockIds(p)) ?? null, { type: pick(M.TEXT_TYPES)!, text: 'x', indent: ri(3) }); }],
    ['enterSameSpot', 3, () => { let b = liveBlock((x) => M.isTextType(typ(x))); for (let i = 0; b && i < 30; i++) b = E.splitLines(b, 'a\nb')?.id; }],
    ['addSubpage', 4, () => { const p = anyPage(); if (p) M.addSubpage(p, pick(M.liveBlockIds(p)), 'sub'); }],
    ['addTable', 3, () => { const p = anyPage(); if (p) M.addTableBlock(p, undefined, [['a', 'b'], ['c']]); }],
    ['convertToSubpage', 2, () => { const b = liveBlock((x) => M.isTextType(typ(x))); if (b) M.convertToSubpage(b); }],
    ['convertToTable', 2, () => { const b = liveBlock((x) => M.isTextType(typ(x))); if (b) M.convertToTable(b); }],
    ['turnInto', 4, () => { const b = liveBlock((x) => M.isTextType(typ(x))); if (b) M.updateBlock(b, { type: pick(M.TEXT_TYPES)! }); }],
    ['setLang', 2, () => { const b = liveBlock((x) => typ(x) === 'code'); if (b) M.updateBlock(b, { lang: pick(['ts', 'html', '', 'java'])! }); }],
    ['setDue', 2, () => { const b = liveBlock((x) => typ(x) === 'task'); if (b) M.updateBlock(b, { due: '2026-12-0' + (1 + ri(9)) }); }],
    ['backspaceAtStart', 4, () => { const b = liveBlock((x) => M.isTextType(typ(x))); if (b) E.backspaceAtStart(b); }],
    ['splitLines', 5, () => { const b = liveBlock((x) => M.isTextType(typ(x))); if (b) E.splitLines(b, 'a\nb' + (rnd() < 0.5 ? '\nc' : '')); }],
    ['indent', 4, () => { const b = liveBlock(); if (b) E.indent(b, rnd() < 0.6 ? 1 : -1); }],
    ['trashBlock', 5, () => { const b = liveBlock(); if (b) M.trashBlock(b); }],
    ['trashBlocks', 2, () => { const b = liveBlock(); if (b) M.trashBlocks([b]); }],
    ['restoreBlock', 4, () => { const b = anyBlock((x) => !!cell('blocks', x, 'trashedAt')); if (b) M.restoreBlock(b); }],
    ['deleteBlockForever', 3, () => { const b = anyBlock((x) => !!cell('blocks', x, 'trashedAt') && M.isPageAlive(cell('blocks', x, 'pageId'))); if (b) M.deleteBlockForever(b); }],
    ['removeBlock', 2, () => { const b = liveBlock(); if (b) M.removeBlock(b); }],
    ['moveBlock', 4, () => { const b = liveBlock(); if (b) M.moveBlock(b, rnd() < 0.5 ? -1 : 1); }],
    ['moveGroup', 4, () => { const b = liveBlock(); if (!b) return; const g = M.blockGroup(b); M.moveGroup(g, rnd() < 0.3 ? null : pick(M.liveBlockIds(cell('blocks', b, 'pageId')).filter((x) => !g.includes(x))) ?? null); }],
    ['moveBlockToPage', 3, () => { const b = liveBlock(); const p = anyPage(); if (b && p) M.moveBlockToPage(b, p); }],
    ['movePage', 3, () => { const p = pick(livePages()); const to = anyPage(); if (!p || !to) return; const sib = pick(M.childPages(to)); M.movePage(p, to, !sib || rnd() < 0.3 ? 'end' : rnd() < 0.5 ? { before: sib } : { after: sib }); }],
    ['moveBlocksToPage', 3, () => { const b = liveBlock(); const p = anyPage(); if (b && p) M.moveBlocksToPage([b], p); }],
    ['turnIntoPage', 2, () => { const b = liveBlock(); if (b) M.turnIntoPage([b], 'tp'); }],
    ['insertPasted', 5, () => { const b = liveBlock((x) => M.isTextType(typ(x))); if (b) M.insertPasted(b, rnd() < 0.5 ? '' : 'pre', rnd() < 0.5 ? '' : 'post', parseMarkdown(randomText()) as M.PasteBlock[]); }],
    ['copyPaste', 4, () => { const b = liveBlock(); const p = anyPage(); if (!b || !p) return; const clip = M.clipBlocks([b]); if (rnd() < 0.5) M.trashBlocks([b]); M.pasteClipBlocks(p, pick(M.liveBlockIds(p)) ?? null, JSON.parse(JSON.stringify(clip)), ri(8)); }],
    ['pasteCutPageTwice', 1, () => { const b = liveBlock((x) => typ(x) === 'page'); const p = anyPage(); if (!b || !p) return; const clip = M.clipBlocks([b]); M.trashBlocks([b]); M.pasteClipBlocks(p, null, clip, 0); M.pasteClipBlocks(p, null, clip, 0); }],
    ['tableAxis', 5, () => { const b = liveBlock((x) => typ(x) === 'table'); if (!b) return; const ax = rnd() < 0.5 ? 'tableRows' : 'tableCols'; const list = M.tableAxis(b, ax); if (rnd() < 0.5) M.insertTableAxis(b, ax, rnd() < 0.2 ? null : pick(list)); else M.deleteTableAxis(b, ax, pick(list)!); }],
    ['setCell', 3, () => { const b = liveBlock((x) => typ(x) === 'table'); if (!b) return; const r = pick(M.tableAxis(b, 'tableRows')); const c = pick(M.tableAxis(b, 'tableCols')); if (r && c) M.setCellText(b, r, c, 'v'); }],
    ['createSpace', 2, () => { M.createSpace('s'); }],
    ['trashSpace', 1, () => { const s = pick(M.liveSpaceIds()); if (s && M.liveSpaceIds().length > 1) M.trashSpace(s); }],
    ['restoreSpace', 1, () => { const s = pick(ids('spaces').filter((x) => cell('spaces', x, 'trashedAt'))); if (s) M.restoreSpace(s); }],
    ['deleteSpaceForever', 1, () => { const s = pick(ids('spaces').filter((x) => cell('spaces', x, 'trashedAt'))); if (s) M.deleteSpaceForever(s); }],
    ['setPrimarySpace', 1, () => { const s = pick(M.liveSpaceIds()); if (s) M.setPrimarySpace(s); }],
    ['emptyTrash', 0.5, () => { M.emptyTrash(); }],
    // Another device did something conflicting meanwhile; the sync merge is followed by a repair.
    ['syncConflict', 2, () => {
      const b = liveBlock((x) => M.isTextType(typ(x)));
      const p = anyPage();
      const kind = ri(4);
      otherDevice((other) => {
        if (kind === 0 && b) { // same block turned into a different sub-page
          const c = 'other' + Math.random().toString(36).slice(2);
          other.setRow('pages', c, { spaceId: String(other.getCell('pages', cell('blocks', b, 'pageId'), 'spaceId') ?? ''), parentBlockId: b, title: 'other', createdAt: 1, updatedAt: 1 });
          other.setPartialRow('blocks', b, { type: 'page', childPageId: c });
        } else if (kind === 1 && p) { // a page deleted forever there
          other.delRow('pages', p);
        } else if (kind === 2 && b && p) { // a block moved there
          other.setPartialRow('blocks', b, { pageId: p, order: 1 });
        } else if (kind === 3 && p) { // inserted at the same spot as here
          const after = pick(M.liveBlockIds(p));
          const o = after ? cell('blocks', after, 'order') + 0.5 : 1;
          other.setRow('blocks', 'x' + Math.random().toString(36).slice(2), { pageId: p, type: 'text', text: 'there', order: o, indent: 0 });
        }
        if (kind === 0 && b) M.convertToSubpage(b, 'here'); // …and here too (before the merge lands)
        if (kind === 3 && p) { const after = pick(M.liveBlockIds(p)); if (after) store.setCell('blocks', M.addBlock(p, after, { text: 'here' }), 'order', cell('blocks', after, 'order') + 0.5); }
      });
      const needs = M.treeNeedsRepair();
      const fixes = M.repairTree();
      if (needs !== fixes > 0) throw new Error(`treeNeedsRepair() ${needs} but repairTree() fixed ${fixes}`);
    }],
  ];
  const total = OPS.reduce((n, o) => n + o[1], 0);
  const problems = new Map<string, string>();
  const history: string[] = [];
  M.seedIfEmpty();
  for (let step = 0; step < steps; step++) {
    let r = rnd() * total;
    const op = OPS.find((o) => (r -= o[1]) < 0) ?? OPS[0];
    history.push(op[0]);
    try {
      op[2]();
    } catch (e: any) {
      const k = `crash in ${op[0]}`;
      if (!problems.has(k)) problems.set(k, String(e?.stack ?? e).split('\n').slice(0, 3).join(' | '));
    }
    for (const p of invariants()) {
      const k = p.split(' ')[0];
      if (!problems.has(k)) problems.set(k, `step ${step}: ${p} after ${history.slice(-4).join(', ')}`);
    }
    if (M.treeNeedsRepair() && !problems.has('needs-repair')) problems.set('needs-repair', `step ${step}: intact tree flagged after ${history.slice(-4).join(', ')}`);
    if (step % 500 === 499) {
      const before = JSON.stringify(store.getTables());
      const parsed = parseBackup(JSON.stringify(await createBackup()));
      if (!parsed.ok) problems.set('backup-parse', parsed.error);
      else {
        if (parsed.summary.skipped) problems.set('backup-skipped', `step ${step}: ${parsed.summary.skipped}`);
        await importBackup(parsed.backup, 'replace');
        const diff = tablesDiff(before);
        if (diff.length) problems.set('backup-roundtrip', `step ${step}: ${JSON.stringify(diff.slice(0, 2))}`);
      }
    }
  }
  return [...problems].map(([k, v]) => `${k}: ${v}`);
}

await assertions();
const steps = Number(process.argv[2] ?? 3000);
const seeds = process.argv[3] ? process.argv[3].split(',').map(Number) : [1, 2, 3, 4, 5];
for (const s of seeds) {
  const problems = await fuzz(steps, s);
  eq(`fuzz seed ${s} × ${steps} steps: no invariant breaks`, problems, []);
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
