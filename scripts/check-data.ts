/**
 * Data-module checks (src/data): what each operation does to the notes, one behaviour at a time – where blocks and
 * pages end up, what the Trash and "Delete forever" remove (and what they leave alone), what a backup import keeps,
 * what a tree repair fixes. test:model's fuzz run proves the tree stays valid; these prove the right thing happened.
 * Written against the survivors of `npm run mutation` (docs/architecture.md → "Mutation testing").
 *
 *   npm run test:data
 */
import { createMergeableStore } from 'tinybase';
import * as B from '@/data/backup';
import { dropPristineSeed, seedFirstRun, watchFirstEdit } from '@/data/firstRun';
import { deviceStore, localStore, setSyncStatus, statusStore } from '@/data/local';
import * as M from '@/data/model';
import { compareOrder, compareOrderKeys, MIN_GAP, orderBetween, orderKey, toOrder } from '@/data/order';
import { indexes, isHousekeeping, LIVE_BLOCKS, PAGE_LINKS, store, TABLE_COLS, TABLE_ROWS, undoSkip, withoutUndo } from '@/data/store';
import { zipBackup } from '@/lib/backupZip';
import { linkOptions, optionHref } from '@/lib/linkOptions';
import { SPACE_COLOR_IDS } from '@/ui/spaceColors';

let fails = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) {
    fails++;
    console.log(`✗ ${name}\n  got  ${g}\n  want ${w}`);
  } else console.log(`✓ ${name}`);
};

const cell = (t: string, id: string, c: string) => store.getCell(t, id, c) as any;
const ordersOf = (pageId: string) => JSON.stringify(store.getRowIds('blocks').filter((id) => cell('blocks', id, 'pageId') === pageId).map((id) => [id, cell('blocks', id, 'order')]));
const fresh = () => {
  store.setMergeableContent(createMergeableStore().getMergeableContent());
  localStore.delValues();
};
const texts = (pageId: string) => M.liveBlockIds(pageId).map((id) => cell('blocks', id, 'text'));
const rows = (t: string) => store.getRowIds(t).sort();
/** A space with blocks a, b, c on its root page. */
function abc() {
  const { spaceId, rootPageId: P } = M.createSpace('S');
  const a = M.addBlock(P, undefined, { text: 'a' });
  const b = M.addBlock(P, undefined, { text: 'b' });
  const c = M.addBlock(P, undefined, { text: 'c' });
  return { spaceId, P, a, b, c };
}

// ---------- order.ts ----------
{
  eq('orderBetween: empty list', orderBetween(undefined, undefined), 1);
  eq('orderBetween: before the first', orderBetween(undefined, 5), 4);
  eq('orderBetween: after the last', orderBetween(5, undefined), 6);
  eq('orderBetween: the midpoint', orderBetween(1, 2), 1.5);
  eq('orderBetween: a gap of exactly MIN_GAP is not split', orderBetween(0, MIN_GAP), undefined);
  eq('orderBetween: equal neighbours have no room', orderBetween(3, 3), undefined);
  eq('orderBetween: a negative gap has no room', orderBetween(3, 2), undefined);
  eq('orderBetween: no midpoint between adjacent floats', orderBetween(1, 1 + Number.EPSILON * 4), undefined);
  eq('orderBetween: gap above MIN_GAP between big numbers that has no midpoint', orderBetween(2 ** 60, 2 ** 60 + 256), undefined);
  eq('toOrder: damaged values are 0', [toOrder('x'), toOrder(undefined), toOrder(Infinity), toOrder('2.5')], [0, 0, 0, 2.5]);
  eq('compareOrder: by order', Math.sign(compareOrder(1, 'z', 2, 'a')), -1);
  eq('compareOrder: ties by id', [compareOrder(1, 'a', 1, 'b'), compareOrder(1, 'b', 1, 'a'), compareOrder(1, 'a', 1, 'a')], [-1, 1, 0]);
  eq('orderKey: order and id', orderKey('x', 'id'), '0 id');
  eq('compareOrderKeys: by order', Math.sign(compareOrderKeys(orderKey(2, 'a'), orderKey(10, 'a'))), -1);
  eq('compareOrderKeys: ties by id', [compareOrderKeys('1 b', '1 a'), compareOrderKeys('1 a', '1 b'), compareOrderKeys('1 a', '1 a')], [1, -1, 0]);
}

// ---------- reads ----------
{
  fresh();
  const { P, a } = abc();
  eq('getBlock: missing → undefined (not a row of defaults)', [M.getBlock('nope'), M.getPage('nope'), M.spaceOf('nope')], [undefined, undefined, undefined]);
  store.setRow('blocks', 'bare', { pageId: P, order: 9 });
  eq('getBlock: defaults for missing cells', M.getBlock('bare'), {
    pageId: P, type: 'text', text: '', checked: false, due: '', lang: '', indent: 0, order: 9, childPageId: '', image: '',
    imageWidth: 1, imageAspect: 1.5, tableHeader: false, trashedAt: 0, createdAt: 0, updatedAt: 0,
  });
  store.delRow('blocks', 'bare');
  eq('isTextType', [M.isTextType('code'), M.isTextType('page'), M.isTextType('table'), M.isTextType('image')], [true, false, false, false]);
  const sub = M.addSubpage(P, a, 'sub');
  const deep = M.addSubpage(sub.childPageId, undefined, 'deep');
  eq('pagePath: root → … → page', M.pagePath(deep.childPageId), [P, sub.childPageId, deep.childPageId]);
  eq('isPageAlive: a live sub-sub-page', M.isPageAlive(deep.childPageId), true);
  M.trashBlock(sub.blockId);
  eq('isPageAlive: under a trashed page block', [M.isPageAlive(sub.childPageId), M.isPageAlive(deep.childPageId)], [false, false]);
  M.restoreBlock(sub.blockId);
  store.setCell('blocks', sub.blockId, 'type', 'text');
  eq('isPageAlive: an owner that is no longer a page block', M.isPageAlive(sub.childPageId), false);
  store.setCell('blocks', sub.blockId, 'type', 'page');
  store.setCell('blocks', sub.blockId, 'childPageId', 'other');
  eq('isPageAlive: an owner that points at another page', M.isPageAlive(sub.childPageId), false);
  store.setCell('blocks', sub.blockId, 'childPageId', sub.childPageId);
  store.delRow('blocks', sub.blockId);
  eq('pagePath: stops where the owner block is gone', M.pagePath(deep.childPageId), [sub.childPageId, deep.childPageId]);
  eq('isPageAlive: owner gone', M.isPageAlive(sub.childPageId), false);
  // A cycle (two pages owning each other) ends instead of looping.
  fresh();
  store.setRow('pages', 'x', { spaceId: 's', parentBlockId: 'bx', title: 'x' });
  store.setRow('pages', 'y', { spaceId: 's', parentBlockId: 'by', title: 'y' });
  store.setRow('blocks', 'bx', { pageId: 'y', type: 'page', childPageId: 'x', order: 1 });
  store.setRow('blocks', 'by', { pageId: 'x', type: 'page', childPageId: 'y', order: 1 });
  eq('isPageAlive: a cycle is not alive', M.isPageAlive('x'), false);
  eq('pagePath: a cycle stops after 200 pages', M.pagePath('x').length, 200);
}

// ---------- spaces ----------
{
  fresh();
  const s1 = M.createSpace('One');
  eq('createSpace: root page with the title, no parent', M.getPage(s1.rootPageId), {
    spaceId: s1.spaceId, parentBlockId: '', title: 'One', createdAt: cell('pages', s1.rootPageId, 'createdAt'), updatedAt: cell('pages', s1.rootPageId, 'updatedAt'),
  });
  eq('createSpace: default title', M.getPage(M.createSpace().rootPageId)?.title, 'New space');
  store.setCell('spaces', s1.spaceId, 'order', 7);
  const s3 = M.createSpace('Three');
  eq('createSpace: after the highest order', cell('spaces', s3.spaceId, 'order'), 8);
  M.trashSpace(s3.spaceId);
  eq('createSpace: trashed spaces count too', cell('spaces', M.createSpace('Four').spaceId, 'order'), 9);
  fresh();
  const colors = Array.from({ length: SPACE_COLOR_IDS.length }, (_, i) => cell('spaces', M.createSpace(`s${i}`).spaceId, 'color'));
  eq('space colours: each new space takes the next unused one', colors, SPACE_COLOR_IDS);
  eq('space colours: then they cycle', cell('spaces', M.createSpace('x').spaceId, 'color'), SPACE_COLOR_IDS[SPACE_COLOR_IDS.length % SPACE_COLOR_IDS.length]);
  eq('space colours: …by count', cell('spaces', M.createSpace('y').spaceId, 'color'), SPACE_COLOR_IDS[(SPACE_COLOR_IDS.length + 1) % SPACE_COLOR_IDS.length]);
  fresh();
  const p = M.createSpace('p');
  const q = M.createSpace('q');
  M.setSpaceColor(q.spaceId, SPACE_COLOR_IDS[0]);
  eq('setSpaceColor', cell('spaces', q.spaceId, 'color'), SPACE_COLOR_IDS[0]);
  M.setSpaceColor(p.spaceId, SPACE_COLOR_IDS[3]);
  M.setSpaceColor(q.spaceId, SPACE_COLOR_IDS[3]);
  store.delCell('spaces', p.spaceId, 'color');
  const r = M.createSpace('r');
  store.delCell('spaces', r.spaceId, 'color');
  M.ensureSpaceColors();
  eq('ensureSpaceColors: old spaces get distinct unused colours, coloured ones keep theirs',
    [cell('spaces', p.spaceId, 'color'), cell('spaces', q.spaceId, 'color'), cell('spaces', r.spaceId, 'color')], [SPACE_COLOR_IDS[0], SPACE_COLOR_IDS[3], SPACE_COLOR_IDS[1]]);

  // Spaces are listed by their order (not by id); the primary one is the latest star, ties to the larger id.
  fresh();
  for (const [id, order] of [['b', 1], ['a', 2], ['c', 3]] as const) {
    store.setRow('pages', `${id}-root`, { spaceId: id, parentBlockId: '', title: id });
    store.setRow('spaces', id, { rootPageId: `${id}-root`, order, trashedAt: 0 });
  }
  eq('liveSpaceIds: by order', M.liveSpaceIds(), ['b', 'a', 'c']);
  eq('primarySpaceId: no star → the first by order', M.primarySpaceId(), 'b');
  store.setCell('spaces', 'a', 'primaryAt', 5);
  store.setCell('spaces', 'c', 'primaryAt', 3);
  eq('primarySpaceId: the latest star, not the last space with one', M.primarySpaceId(), 'a');
  store.setCell('spaces', 'b', 'primaryAt', 5);
  eq('primarySpaceId: equal stars → the larger id', M.primarySpaceId(), 'b');
  store.setCell('spaces', 'b', 'primaryAt', 'x');
  eq('primarySpaceId: a damaged star counts as none', M.primarySpaceId(), 'a');

  fresh();
  const keep = abc();
  const gone = abc();
  const sub = M.addSubpage(gone.P, undefined, 'sub');
  const inSub = M.addBlock(sub.childPageId, undefined, { text: 'in sub' });
  const t = M.addTableBlock(sub.childPageId, undefined, [['1', '2']]);
  M.trashSpace(gone.spaceId);
  eq('trashSpace: out of the live spaces, nothing deleted', [M.liveSpaceIds(), store.hasRow('blocks', inSub)], [[keep.spaceId], true]);
  M.restoreSpace(gone.spaceId);
  eq('restoreSpace', M.liveSpaceIds(), [keep.spaceId, gone.spaceId]);
  M.deleteSpaceForever(gone.spaceId);
  eq('deleteSpaceForever: space, pages, blocks and table data gone',
    [store.hasRow('spaces', gone.spaceId), store.hasRow('pages', gone.P), store.hasRow('pages', sub.childPageId), store.hasRow('blocks', inSub), store.hasRow('blocks', t), store.getRowCount('tableCells'), store.getRowCount('tableRows')],
    [false, false, false, false, false, 0, 0]);
  eq('deleteSpaceForever: the other space untouched', [M.liveSpaceIds(), texts(keep.P)], [[keep.spaceId], ['a', 'b', 'c']]);
  M.setPageTitle(keep.P, 'Renamed');
  eq('setPageTitle', M.getPage(keep.P)?.title, 'Renamed');
}

// ---------- blocks: add, update, remove, restore ----------
{
  fresh();
  const { P, a, b, c } = abc();
  eq('addBlock: undefined = end', texts(P), ['a', 'b', 'c']);
  M.addBlock(P, null, { text: 'top' });
  M.addBlock(P, a, { text: 'after a' });
  M.addBlock(P, 'not-on-this-page', { text: 'unknown → end' });
  eq('addBlock: null = top, an id = after it, an unknown id = end', texts(P), ['top', 'a', 'after a', 'b', 'c', 'unknown → end']);
  eq('addBlock: defaults', (({ type, text, checked, indent, childPageId, trashedAt }) => ({ type, text, checked, indent, childPageId, trashedAt }))(M.getBlock(b)!),
    { type: 'text', text: 'b', checked: false, indent: 0, childPageId: '', trashedAt: 0 });
  M.updateBlock('nope', { text: 'x' });
  eq('updateBlock: a missing block is not created', store.hasRow('blocks', 'nope'), false);
  const task = M.addBlock(P, undefined, { type: 'task', text: 't', due: '2026-12-08' });
  M.updateBlock(task, { type: 'task' });
  eq('updateBlock: staying a to-do keeps the due date', cell('blocks', task, 'due'), '2026-12-08');
  M.updateBlock(task, { type: 'todo', due: '2026-12-09' });
  eq('updateBlock: a due date given with the new type is kept', cell('blocks', task, 'due'), '2026-12-09');
  M.updateBlock(task, { text: 'only text' });
  eq('updateBlock: no type change keeps it', cell('blocks', task, 'due'), '2026-12-09');
  M.updateBlock(task, { type: 'text' });
  eq('updateBlock: another type drops it', cell('blocks', task, 'due'), '');
  const code = M.addBlock(P, undefined, { type: 'code', text: 'x', lang: 'ts' });
  M.updateBlock(code, { type: 'code' });
  M.updateBlock(code, { text: 'y' });
  eq('updateBlock: staying code keeps the language', cell('blocks', code, 'lang'), 'ts');
  M.updateBlock(code, { type: 'quote', lang: 'js' });
  eq('updateBlock: a language given with the new type is kept', cell('blocks', code, 'lang'), 'js');

  // Trash and restore
  M.trashBlock(b);
  eq('trashBlock: out of the page, still stored', [texts(P).includes('b'), store.hasRow('blocks', b), cell('blocks', b, 'trashedAt') > 0], [false, true, true]);
  M.restoreBlock(b);
  eq('restoreBlock: back in place', [texts(P).slice(0, 5), cell('blocks', b, 'trashedAt')], [['top', 'a', 'after a', 'b', 'c'], 0]);
  M.restoreBlock('nope');
  eq('restoreBlock: a missing block is not created', store.hasRow('blocks', 'nope'), false);
  // Its order taken meanwhile by a block on another page? Doesn't matter – only this page counts.
  const elsewhere = M.createSpace('else').rootPageId;
  M.trashBlock(c);
  store.setRow('blocks', 'x', { pageId: elsewhere, type: 'text', text: 'x', order: cell('blocks', c, 'order'), indent: 0 });
  const cOrder = cell('blocks', c, 'order');
  M.restoreBlock(c);
  eq('restoreBlock: an equal order on another page does not move it', cell('blocks', c, 'order'), cOrder);

  // removeBlock / deleteBlockForever: really gone, with a sub-page tree and table data; nothing else.
  fresh();
  const s = abc();
  const sub = M.addSubpage(s.P, s.a, 'sub');
  const inSub = M.addBlock(sub.childPageId, undefined, { text: 'in sub' });
  const subsub = M.addSubpage(sub.childPageId, undefined, 'subsub');
  const inSubsub = M.addBlock(subsub.childPageId, undefined, { text: 'deep' });
  const tbl = M.addTableBlock(subsub.childPageId, undefined, [['1', '2'], ['3', '4']]);
  const otherTbl = M.addTableBlock(s.P, undefined, [['keep']]);
  const before = { blocks: store.getRowCount('blocks'), pages: store.getRowCount('pages') };
  M.trashBlock(sub.blockId);
  M.deleteBlockForever(sub.blockId);
  eq('deleteBlockForever: the block, its sub-pages and their blocks are gone',
    [sub.blockId, inSub, subsub.blockId, inSubsub, tbl].map((id) => store.hasRow('blocks', id)).concat([sub.childPageId, subsub.childPageId].map((p) => store.hasRow('pages', p))),
    [false, false, false, false, false, false, false]);
  eq('deleteBlockForever: the nested table\'s rows, columns and cells too', [M.tableAxis(tbl, 'tableRows'), M.tableAxis(tbl, 'tableCols'), store.getRowIds('tableCells').filter((k) => cell('tableCells', k, 'blockId') === tbl)], [[], [], []]);
  eq('deleteBlockForever: exactly those rows', [store.getRowCount('blocks'), store.getRowCount('pages')], [before.blocks - 5, before.pages - 2]);
  eq('deleteBlockForever: other content untouched', [texts(s.P).slice(0, 3), M.tableText(otherTbl)], [['a', 'b', 'c'], [['keep']]]);
  M.removeBlock(otherTbl);
  eq('removeBlock: a table block takes its data along', [store.hasRow('blocks', otherTbl), store.getRowCount('tableRows'), store.getRowCount('tableCols'), store.getRowCount('tableCells')], [false, 0, 0, 0]);
  M.removeBlock(s.a);
  eq('removeBlock: a plain block', texts(s.P), ['b', 'c']);
  M.removeBlock('nope');
  eq('removeBlock: a missing block changes nothing', texts(s.P), ['b', 'c']);
}

// ---------- moving blocks ----------
{
  fresh();
  const { P, a, b, c } = abc();
  M.moveBlock(a, -1);
  eq('moveBlock: the first one up stays', texts(P), ['a', 'b', 'c']);
  M.moveBlock(c, 1);
  eq('moveBlock: the last one down stays', texts(P), ['a', 'b', 'c']);
  M.moveBlock(a, 1);
  eq('moveBlock: down', texts(P), ['b', 'a', 'c']);
  M.moveBlock(c, -1);
  eq('moveBlock: up', texts(P), ['b', 'c', 'a']);
  M.trashBlock(b);
  const beforeTrashedMove = ordersOf(P);
  M.moveBlock(b, 1);
  M.moveBlock(b, -1);
  eq('moveBlock: a trashed block does not move (nor does any other)', [ordersOf(P) === beforeTrashedMove, cell('blocks', b, 'trashedAt') > 0], [true, true]);
  M.moveBlock('nope', 1);
  M.restoreBlock(b);

  fresh();
  const s = abc();
  const a1 = M.addBlock(s.P, s.a, { text: 'a1', indent: 1 });
  const a2 = M.addBlock(s.P, a1, { text: 'a2', indent: 2 });
  eq('blockGroup: a block and the blocks indented under it', M.blockGroup(s.a), [s.a, a1, a2]);
  eq('blockGroup: the last block', M.blockGroup(s.c), [s.c]);
  eq('blockGroup: missing', M.blockGroup('nope'), []);
  const shape = () => M.liveBlockIds(s.P).map((id) => `${cell('blocks', id, 'text')}${cell('blocks', id, 'indent') ? ':' + cell('blocks', id, 'indent') : ''}`);
  M.moveGroup([s.a, a1, a2], null);
  eq('moveGroup: to the end', shape(), ['b', 'c', 'a', 'a1:1', 'a2:2']);
  M.moveGroup([s.a, a1, a2], s.b);
  eq('moveGroup: before the first block', shape(), ['a', 'a1:1', 'a2:2', 'b', 'c']);
  M.moveGroup([s.c], s.b);
  eq('moveGroup: before a block', shape(), ['a', 'a1:1', 'a2:2', 'c', 'b']);
  M.moveGroup([a2], s.c);
  eq('moveGroup: a child moved out keeps its indent when it fits', shape(), ['a', 'a1:1', 'a2:2', 'c', 'b']);
  M.moveGroup([a2], s.a);
  eq('moveGroup: to the top, indents shift to fit', shape(), ['a2', 'a', 'a1:1', 'c', 'b']);
  const beforeUnknown = ordersOf(s.P);
  M.moveGroup([s.c], 'not-there');
  M.moveGroup([s.b], 'not-there');
  eq('moveGroup: an unknown target changes nothing', [shape(), ordersOf(s.P) === beforeUnknown], [['a2', 'a', 'a1:1', 'c', 'b'], true]);
  M.moveGroup(['nope'], s.c);
  eq('moveGroup: a missing block changes nothing', shape(), ['a2', 'a', 'a1:1', 'c', 'b']);
  // Many moves to the same spot: the page is renumbered when the gap runs out; the order stays right.
  for (let i = 0; i < 60; i++) M.moveGroup([M.liveBlockIds(s.P)[4]], M.liveBlockIds(s.P)[1]);
  eq('moveGroup: 60 moves to the same spot', new Set(M.liveBlockIds(s.P).map((id) => cell('blocks', id, 'order'))).size, 5);
  M.moveGroup([s.b, s.c], null);
  M.moveGroup([s.b], s.c);
  eq('moveGroup: a gap that holds just one block more', shape().slice(-2), ['b', 'c']);
  const o = (id: string) => cell('blocks', id, 'order');
  const [x, y] = M.liveBlockIds(s.P).slice(0, 2);
  store.setCell('blocks', x, 'order', 2);
  store.setCell('blocks', y, 'order', 2 * (1 + Number.EPSILON)); // the next number after 2: no room at all
  const z = M.liveBlockIds(s.P)[4];
  M.moveGroup([z], y);
  eq('moveGroup: a gap too small for the group → renumbered, lands in place', [M.liveBlockIds(s.P).indexOf(z), M.liveBlockIds(s.P).map(o).every((v, i, all) => i === 0 || v > all[i - 1])], [2, true]);

  // moveBlockToPage: the block (and its sub-page tree) moves to the end of a live page, into its space.
  fresh();
  const from = abc();
  const to = abc();
  const sub = M.addSubpage(from.P, undefined, 'sub');
  const deep = M.addSubpage(sub.childPageId, undefined, 'deep');
  M.updateBlock(sub.blockId, { indent: 2 });
  M.moveBlockToPage(sub.blockId, to.P);
  eq('moveBlockToPage: at the end, indent 0', [M.liveBlockIds(to.P).at(-1), cell('blocks', sub.blockId, 'indent')], [sub.blockId, 0]);
  eq('moveBlockToPage: the sub-page tree follows into the space', [M.spaceOf(sub.childPageId), M.spaceOf(deep.childPageId)], [to.spaceId, to.spaceId]);
  M.moveBlockToPage(sub.blockId, deep.childPageId);
  eq('moveBlockToPage: not into its own sub-page', cell('blocks', sub.blockId, 'pageId'), to.P);
  M.moveBlockToPage(sub.blockId, sub.childPageId);
  eq('moveBlockToPage: not into itself', cell('blocks', sub.blockId, 'pageId'), to.P);
  const order = cell('blocks', to.a, 'order');
  M.moveBlockToPage(to.a, to.P);
  eq('moveBlockToPage: to its own page changes nothing', cell('blocks', to.a, 'order'), order);
  M.moveBlockToPage(from.a, sub.childPageId);
  eq('moveBlockToPage: a plain block into a sub-page, at the end', texts(sub.childPageId), ['', 'a']);
  M.moveBlockToPage('nope', to.P);
  eq('moveBlockToPage: a missing block is not created', store.hasRow('blocks', 'nope'), false);

  // moveBlocksToPage: a selection with its children, relative indents kept, in order at the end.
  fresh();
  const f = abc();
  const t = abc();
  const b1 = M.addBlock(f.P, f.b, { text: 'b1', indent: 1 });
  M.updateBlock(f.b, { indent: 1 });
  M.updateBlock(b1, { indent: 2 });
  const sp = M.addSubpage(f.P, undefined, 'sp');
  eq('moveBlocksToPage: moved', M.moveBlocksToPage([f.b, sp.blockId], t.P), true);
  eq('moveBlocksToPage: in order at the end, relative indent', M.liveBlockIds(t.P).map((id) => [cell('blocks', id, 'text'), cell('blocks', id, 'indent')]),
    [['a', 0], ['b', 0], ['c', 0], ['b', 1], ['b1', 2], ['', 0]]);
  eq('moveBlocksToPage: a moved sub-page follows into the space', M.spaceOf(sp.childPageId), t.spaceId);
  eq('moveBlocksToPage: left behind', texts(f.P), ['a', 'c']);
  eq('moveBlocksToPage: nothing selected', M.moveBlocksToPage([], t.P), false);
  eq('moveBlocksToPage: a page into itself refused', [M.moveBlocksToPage([sp.blockId], sp.childPageId), cell('blocks', sp.blockId, 'pageId')], [false, t.P]);
  eq('moveBlocksToPage: …also with other blocks selected', [M.moveBlocksToPage([t.c, sp.blockId], sp.childPageId), cell('blocks', t.c, 'pageId')], [false, t.P]);
  M.trashSpace(f.spaceId);
  eq('moveBlocksToPage: into a trashed space refused', M.moveBlocksToPage([t.a], f.P), false);

  // turnIntoPage: a new sub-page where the first block was, holding the blocks.
  fresh();
  const u = abc();
  M.updateBlock(u.b, { indent: 1 });
  const b2 = M.addBlock(u.P, u.b, { text: 'b2', indent: 2 });
  const page = M.turnIntoPage([u.b], '  Title  ')!;
  eq('turnIntoPage: the page block where the first block was, at its indent',
    M.liveBlockIds(u.P).map((id) => [cell('blocks', id, 'type'), cell('blocks', id, 'indent')]), [['text', 0], ['page', 1], ['text', 0]]);
  eq('turnIntoPage: title trimmed, blocks inside with relative indent', [M.getPage(page)?.title, M.liveBlockIds(page).map((id) => [cell('blocks', id, 'text'), cell('blocks', id, 'indent')])],
    ['Title', [['b', 0], ['b2', 1]]]);
  eq('turnIntoPage: the same blocks, moved', [cell('blocks', u.b, 'pageId'), cell('blocks', b2, 'pageId')], [page, page]);
  const first = M.turnIntoPage([u.a], 'first')!;
  eq('turnIntoPage: the first block of the page (with the indented page block under it)', [M.liveBlockIds(u.P).length, cell('blocks', M.liveBlockIds(u.P)[0], 'childPageId'), M.liveBlockIds(first).length], [2, first, 2]);
  eq('turnIntoPage: nothing selected', M.turnIntoPage([], 'x'), undefined);
  M.trashBlocks([u.c]);
  eq('trashBlocks', texts(u.P), ['']);
  const kid = M.addBlock(first, undefined, { text: 'kid', indent: 1 });
  M.trashBlocks([M.liveBlockIds(first)[0]]);
  eq('trashBlocks: with the blocks indented under it', [texts(first), cell('blocks', kid, 'trashedAt') > 0], [[], true]);
  fresh();
  const v = abc();
  const mid = M.turnIntoPage([v.b], 'mid')!;
  eq('turnIntoPage: in the middle of the page, where the block was', M.liveBlockIds(v.P).map((id) => cell('blocks', id, 'childPageId') || cell('blocks', id, 'text')), ['a', mid, 'c']);
}

// ---------- organising pages ----------
{
  fresh();
  const { spaceId, P, a } = abc();
  const A = M.addSubpage(P, a, 'A');
  const Bp = M.addSubpage(P, undefined, 'B');
  const t = M.addBlock(P, undefined, { text: 't' });
  eq('childPages: live sub-pages in order (not other blocks)', M.childPages(P), [A.childPageId, Bp.childPageId]);
  M.trashBlock(Bp.blockId);
  eq('childPages: not trashed ones', M.childPages(P), [A.childPageId]);
  M.restoreBlock(Bp.blockId);
  // A plain block that still carries a childPageId (a damaged row) is not a sub-page.
  store.setCell('blocks', t, 'childPageId', 'ghost');
  eq('childPages: only page blocks', M.childPages(P), [A.childPageId, Bp.childPageId]);
  store.setCell('blocks', t, 'childPageId', '');

  const other = M.createSpace('Other');
  eq('movePage: into another space', M.movePage(A.childPageId, other.rootPageId), true);
  eq('movePage: its space follows', M.spaceOf(A.childPageId), other.spaceId);
  eq('movePage: back, before B', M.movePage(A.childPageId, P, { before: Bp.childPageId }), true);
  eq('movePage: in place, space back', [M.childPages(P), M.spaceOf(A.childPageId)], [[A.childPageId, Bp.childPageId], spaceId]);
  eq('movePage: before a page that is not a sibling', M.movePage(Bp.childPageId, P, { before: other.rootPageId }), false);
  eq('movePage: after a missing page', M.movePage(Bp.childPageId, P, { after: 'ghost' }), false);
  eq('movePage: a missing page', M.movePage('ghost', P), false);
  eq('movePage: a page whose owner no longer points back', (() => {
    store.setCell('pages', Bp.childPageId, 'parentBlockId', A.blockId);
    const r = M.movePage(Bp.childPageId, other.rootPageId);
    store.setCell('pages', Bp.childPageId, 'parentBlockId', Bp.blockId);
    return r;
  })(), false);
  eq('movePage: a page whose owner is not a page block', (() => {
    store.setCell('blocks', Bp.blockId, 'type', 'text');
    const r = M.canMovePage(Bp.childPageId, other.rootPageId);
    store.setCell('blocks', Bp.blockId, 'type', 'page');
    return r;
  })(), false);
  eq('movePage: after a sibling whose block has no page', (() => {
    store.setCell('blocks', A.blockId, 'childPageId', 'zzz');
    const r = M.canMovePage(Bp.childPageId, P, { after: A.childPageId });
    store.setCell('blocks', A.blockId, 'childPageId', A.childPageId);
    return r;
  })(), false);
  eq('movePage: B after A is where it is', M.canMovePage(Bp.childPageId, P, { after: A.childPageId }), false);
  eq('movePage: A before B is where it is', M.canMovePage(A.childPageId, P, { before: Bp.childPageId }), false);
  eq('movePage: A after B moves', M.movePage(A.childPageId, P, { after: Bp.childPageId }), true);
  eq('movePage: …', M.childPages(P), [Bp.childPageId, A.childPageId]);
  eq('movePage: to the end of its own page when it is not last', M.movePage(Bp.childPageId, P), true);
  eq('movePage: …at the very end', M.liveBlockIds(P).at(-1), Bp.blockId);
  // after a sibling with indented blocks: they stay with the sibling (the moved block is not one of them)
  const C = M.addSubpage(P, A.blockId, 'C');
  M.updateBlock(C.blockId, { indent: 1 });
  eq('setup: C indented right after A', M.blockGroup(A.blockId), [A.blockId, C.blockId]);
  eq('movePage: C after A, where it is (only A\'s other indented blocks count)', M.movePage(C.childPageId, P, { after: A.childPageId }), false);
  eq('movePage: …and stays', [M.liveBlockIds(P).indexOf(C.blockId) - M.liveBlockIds(P).indexOf(A.blockId), cell('blocks', C.blockId, 'indent')], [1, 1]);
  const D = M.addSubpage(P, C.blockId, 'D');
  M.updateBlock(D.blockId, { indent: 1 });
  eq('movePage: after a sibling with indented blocks → after them, at the sibling\'s indent', [M.movePage(Bp.childPageId, P, { after: A.childPageId }), M.liveBlockIds(P).indexOf(Bp.blockId) - M.liveBlockIds(P).indexOf(D.blockId), cell('blocks', Bp.blockId, 'indent')], [true, 1, 0]);
}

// ---------- page links, all pages, search ----------
{
  fresh();
  const s = M.createSpace('Home');
  const w = M.createSpace('Work');
  const plan = M.addSubpage(w.rootPageId, undefined, 'Plan');
  const untitled = M.addSubpage(w.rootPageId, undefined, '');
  M.addBlock(s.rootPageId, undefined, { text: `see [Plan](page:${plan.childPageId}) and [W](page:${w.rootPageId})` });
  const tbl = M.addTableBlock(s.rootPageId, undefined, [[`[U](page:${untitled.childPageId})`, 'x']]);
  const self = M.addBlock(plan.childPageId, undefined, { text: `[me](page:${plan.childPageId})` });
  const trashed = M.addBlock(w.rootPageId, undefined, { text: `[Plan](page:${plan.childPageId})` });
  M.trashBlock(trashed);
  M.trashBlock(tbl);
  eq('backlinks: not from a trashed table', M.backlinks(untitled.childPageId), []);
  M.restoreBlock(tbl);
  eq('backlinks: live pages linking here, not itself, not trashed blocks', M.backlinks(plan.childPageId), [{ id: s.rootPageId, path: ['Home'] }]);
  eq('backlinks: from table cells', M.backlinks(untitled.childPageId), [{ id: s.rootPageId, path: ['Home'] }]);
  M.addBlock(untitled.childPageId, undefined, { text: `[P](page:${plan.childPageId})` });
  eq('backlinks: sorted by path, untitled pages named', M.backlinks(plan.childPageId), [{ id: s.rootPageId, path: ['Home'] }, { id: untitled.childPageId, path: ['Work', 'Untitled'] }]);
  M.trashSpace(s.spaceId);
  eq('backlinks: not from a trashed space', M.backlinks(plan.childPageId), [{ id: untitled.childPageId, path: ['Work', 'Untitled'] }]);
  M.restoreSpace(s.spaceId);
  eq('backlinks: none', M.backlinks(s.rootPageId), []);
  void self;
  eq('pageLinkState', [M.pageLinkState(plan.childPageId), M.pageLinkState('ghost')], [{ state: 'live', title: 'Plan' }, { state: 'missing', title: '' }]);
  M.trashBlock(plan.blockId);
  eq('pageLinkState: trashed', M.pageLinkState(plan.childPageId), { state: 'trashed', title: 'Plan' });
  eq('allPages: live pages with their path, sorted', M.allPages(), [
    { id: s.rootPageId, spaceId: s.spaceId, path: ['Home'] },
    { id: w.rootPageId, spaceId: w.spaceId, path: ['Work'] },
    { id: untitled.childPageId, spaceId: w.spaceId, path: ['Work', 'Untitled'] },
  ]);
  M.restoreBlock(plan.blockId);
  M.addSubpage(s.rootPageId, undefined, 'Planets');
  M.addSubpage(s.rootPageId, undefined, 'My plan');
  M.addSubpage(s.rootPageId, undefined, 'Airplane');
  M.addSubpage(s.rootPageId, undefined, 'Zebra');
  M.addSubpage(s.rootPageId, undefined, 'Yak');
  eq('searchPages: exact, prefix, word, substring; none without a match',
    M.searchPages('plan').map((p) => [p.title, p.path.length]), [['Plan', 2], ['Planets', 2], ['My plan', 2], ['Airplane', 2]]);
  eq('searchPages: result shape', M.searchPages('Plan', 1), [{ id: plan.childPageId, title: 'Plan', path: ['Work', 'Plan'], spaceId: w.spaceId }]);
  eq('searchPages: shorter path first on equal score, then by title', M.searchPages('').slice(0, 3).map((p) => p.title), ['Home', 'Work', 'Airplane']);
  eq('searchPages: nothing', M.searchPages('zzz'), []);
  eq('searchPages: default limit 8', M.searchPages('').length, 8);
  // `[[`, `@` and ⌘K link only existing pages: no row creates one, and nothing matching means no rows (picker closed).
  eq('linkOptions: matching pages only, no create row', linkOptions('Plan').map((o) => o.kind === 'page' && o.title), ['Plan', 'Planets', 'My plan', 'Airplane']);
  eq('linkOptions: nothing matching, no rows', [linkOptions('Recipes'), linkOptions('Recipes', { url: true })], [[], []]);
  eq('linkOptions (⌘K): a web address is its only row when no page matches', linkOptions('plan.com', { url: true }).map((o) => o.kind), ['url']);
  eq('linkOptions (⌘K): a search is pages only, no create row', linkOptions('plan', { url: true }).map((o) => o.kind), ['page', 'page', 'page', 'page']);
  eq('optionHref: page and web links', [optionHref({ kind: 'page', id: 'p1', title: 'Plan', path: [], spaceId: 's' }), optionHref({ kind: 'url', href: 'https://a.b' })],
    [{ href: 'page:p1', label: 'Plan' }, { href: 'https://a.b', label: 'https://a.b' }]);
  eq('optionHref: Move to…\'s "New sub-page here" makes no link', optionHref({ kind: 'new', label: 'New sub-page here', hint: '' }), null);
}

// ---------- paste ----------
{
  fresh();
  const { P, a } = abc();
  const at = (id: string) => (({ type, text, indent, checked, due, lang, image, tableHeader }) => ({ type, text, indent, checked, due, lang, image, tableHeader }))(M.getBlock(id)!);
  // Empty text block: it becomes the first pasted block (all its cells).
  const e = M.addBlock(P, undefined, { text: '', indent: 1 });
  const r1 = M.insertPasted(e, '', '', [
    { type: 'task', text: 'todo', indent: 1, checked: true, due: '2026-12-08' },
    { type: 'code', text: 'x', indent: 0, lang: 'ts' },
    { type: 'image', text: '', indent: 0, image: 'img.png' },
    { type: 'table', text: '', indent: 0, rows: [['h'], ['v']], header: true },
    { type: 'table', text: '', indent: 0 },
    { type: 'text', text: 'last', indent: 0, due: '2026-12-08', lang: 'ts' },
  ]);
  const ids = [e, ...M.liveBlockIds(P).slice(4)];
  eq('insertPasted into an empty block: it becomes the first pasted block', at(e), { type: 'task', text: 'todo', indent: 2, checked: true, due: '2026-12-08', lang: '', image: '', tableHeader: false });
  eq('insertPasted: code keeps its language, an image its file, a table its cells and header', [at(ids[1]).lang, at(ids[2]).image, M.tableText(ids[3]), at(ids[3]).tableHeader, M.tableText(ids[4]), at(ids[4]).tableHeader], ['ts', 'img.png', [['h'], ['v']], true, [['']], false]);
  eq('insertPasted: a due date or language only on the block type that has one', [at(ids[5]).due, at(ids[5]).lang], ['', '']);
  eq('insertPasted: indents relative to the block', ids.map((id) => at(id).indent), [2, 1, 1, 1, 1, 1]);
  eq('insertPasted: the caret at the end of the last block', r1, { id: ids[5], caret: 4 });
  // An empty table head in an empty block.
  const e2 = M.addBlock(P, undefined, { text: '' });
  M.insertPasted(e2, '', '', [{ type: 'table', text: '', indent: 0, rows: [['1', '2']], header: false }, { type: 'image', text: '', indent: 0, image: 'i' }]);
  eq('insertPasted: a table into an empty block', [at(e2).type, M.tableText(e2), at(e2).tableHeader], ['table', [['1', '2']], false]);
  // Text before the cursor: plain text continues the block, the rest follows; text after the cursor goes last.
  const r2 = M.insertPasted(a, 'a', 'Z', [{ type: 'text', text: '1', indent: 0 }, { type: 'bullet', text: '2', indent: 0 }]);
  eq('insertPasted after text: the first line continues it, text after the cursor at the end', [texts(P).slice(0, 2), r2.caret], [['a1', '2Z'], 1]);
  const h = M.addBlock(P, null, { type: 'h1', text: 'H' });
  M.insertPasted(h, 'H', '', [{ type: 'h1', text: 'same', indent: 0 }, { type: 'quote', text: 'q', indent: 0, checked: true }]);
  eq('insertPasted: the same type continues the block too', [texts(P).slice(0, 2), at(M.liveBlockIds(P)[1]).checked], [['Hsame', 'q'], true]);
  const h2 = M.addBlock(P, null, { type: 'h2', text: 'H2' });
  M.insertPasted(h2, 'H2', 'tail', [{ type: 'code', text: 'c', indent: 0 }]);
  eq('insertPasted: another type starts a new block; text after code goes into a new text block',
    M.liveBlockIds(P).slice(0, 3).map((id) => [at(id).type, at(id).text]), [['h2', 'H2'], ['code', 'c'], ['text', 'tail']]);
  const t = M.addBlock(P, null, { type: 'text', text: 'T' });
  M.insertPasted(t, 'T', 'tail', [{ type: 'table', text: '', indent: 0, rows: [['x']] }]);
  eq('insertPasted: a table never merges into text; text after it gets its own block',
    M.liveBlockIds(P).slice(0, 3).map((id) => [at(id).type, at(id).text]), [['text', 'T'], ['table', ''], ['text', 'tail']]);
  const sp = M.addBlock(P, null, { type: 'text', text: ' ' });
  M.insertPasted(sp, ' ', '', [{ type: 'h3', text: 'blank', indent: 0 }]);
  eq('insertPasted: a block of only spaces counts as empty', [at(sp).type, at(sp).text], ['h3', 'blank']);
  const bl = M.addBlock(P, null, { type: 'bullet', text: '' });
  M.insertPasted(bl, '', '', [{ type: 'h3', text: 'h', indent: 0 }]);
  eq('insertPasted: an empty non-text block stays and the paste follows', M.liveBlockIds(P).slice(0, 2).map((id) => [at(id).type, at(id).text]), [['bullet', ''], ['h3', 'h']]);
  eq('insertPasted: nothing pasted', M.insertPasted(a, 'ab', 'c', []), { id: a, caret: 2 });
  eq('insertPasted: a missing block', M.insertPasted('nope', 'ab', '', [{ type: 'text', text: 'x', indent: 0 }]), { id: 'nope', caret: 2 });

  // Copy → paste in the app
  fresh();
  const s = abc();
  const img = M.addBlock(s.P, undefined, { type: 'image', image: 'p.png', imageWidth: 0.5, imageAspect: 2, indent: 2 });
  const task = M.addBlock(s.P, undefined, { type: 'task', text: 't', due: '2026-12-08', checked: true, indent: 1 });
  const code = M.addBlock(s.P, undefined, { type: 'code', text: 'c', lang: 'sql', indent: 1 });
  const plainTask = M.addBlock(s.P, undefined, { type: 'task', text: 'no due', indent: 1 });
  const tbl = M.addTableBlock(s.P, undefined, [['a', 'b']], false);
  const sub = M.addSubpage(s.P, undefined, 'Sub');
  M.updateBlock(tbl, { indent: 1 });
  M.updateBlock(sub.blockId, { indent: 1 });
  const clip = M.clipBlocks([img, task, code, plainTask, tbl, sub.blockId]);
  eq('clipBlocks: each kind with what it needs, indents relative to the shallowest', clip, [
    { type: 'image', text: '', indent: 1, checked: false, image: 'p.png', imageWidth: 0.5, imageAspect: 2 },
    { type: 'task', text: 't', indent: 0, checked: true, due: '2026-12-08' },
    { type: 'code', text: 'c', indent: 0, checked: false, lang: 'sql' },
    { type: 'task', text: 'no due', indent: 0, checked: false },
    { type: 'table', text: '', indent: 0, checked: false, rows: [['a', 'b']], header: false },
    { type: 'page', text: '', indent: 0, checked: false, subpage: { blockId: sub.blockId, pageId: sub.childPageId, title: 'Sub' } },
  ]);
  eq('clipBlocks: nothing', M.clipBlocks(['nope']), []);
  const dest = M.createSpace('Dest');
  const pasted = M.pasteClipBlocks(dest.rootPageId, null, JSON.parse(JSON.stringify(clip)), 1);
  eq('pasteClipBlocks: a copied (not cut) page becomes a link to it', [pasted.asTitles, pasted.nested, cell('blocks', pasted.ids[5], 'text')], [1, 0, `[Sub](page:${sub.childPageId})`]);
  eq('pasteClipBlocks: the page keeps its one owner', [cell('pages', sub.childPageId, 'parentBlockId'), M.isPageAlive(sub.childPageId)], [sub.blockId, true]);
  eq('pasteClipBlocks: blocks as copied, indented from the base', pasted.ids.map((id) => at(id)), [
    { type: 'image', text: '', indent: 2, checked: false, due: '', lang: '', image: 'p.png', tableHeader: false },
    { type: 'task', text: 't', indent: 1, checked: true, due: '2026-12-08', lang: '', image: '', tableHeader: false },
    { type: 'code', text: 'c', indent: 1, checked: false, due: '', lang: 'sql', image: '', tableHeader: false },
    { type: 'task', text: 'no due', indent: 1, checked: false, due: '', lang: '', image: '', tableHeader: false },
    { type: 'table', text: '', indent: 1, checked: false, due: '', lang: '', image: '', tableHeader: false },
    { type: 'text', text: `[Sub](page:${sub.childPageId})`, indent: 1, checked: false, due: '', lang: '', image: '', tableHeader: false },
  ]);
  eq('pasteClipBlocks: image size and table cells', [cell('blocks', pasted.ids[0], 'imageWidth'), cell('blocks', pasted.ids[0], 'imageAspect'), M.tableText(pasted.ids[4])], [0.5, 2, [['a', 'b']]]);
  eq('pasteClipBlocks: in order at the top', M.liveBlockIds(dest.rootPageId), pasted.ids);
  const img2 = M.pasteClipBlocks(dest.rootPageId, pasted.ids[0], [{ type: 'image', text: '', indent: 9 } as M.ClipBlock, { type: 'table', text: '', indent: -5, header: true } as M.ClipBlock], 2);
  eq('pasteClipBlocks: after a block; image defaults; indent clamped 0–6; an empty table gets one cell',
    [M.liveBlockIds(dest.rootPageId).indexOf(img2.ids[0]), at(img2.ids[0]).image, cell('blocks', img2.ids[0], 'imageWidth'), cell('blocks', img2.ids[0], 'imageAspect'), at(img2.ids[0]).indent, at(img2.ids[1]).indent, M.tableText(img2.ids[1]), at(img2.ids[1]).tableHeader],
    [1, '', 1, 1.5, 6, 0, [['']], true]);
  // Cut and paste a page: the same block moves (out of the Trash), with its tree, into the new space.
  M.trashBlocks([sub.blockId]);
  const inner = M.addSubpage(sub.childPageId, undefined, 'inner');
  const cut = M.pasteClipBlocks(dest.rootPageId, null, M.clipBlocks([sub.blockId]).length ? M.clipBlocks([sub.blockId]) : clip.slice(5), 3);
  eq('pasteClipBlocks: a cut page moves – same block, out of the Trash', [cut.ids, cut.asTitles, cell('blocks', sub.blockId, 'pageId'), cell('blocks', sub.blockId, 'trashedAt'), cell('blocks', sub.blockId, 'indent')], [[sub.blockId], 0, dest.rootPageId, 0, 3]);
  eq('pasteClipBlocks: …at the top, its tree in the new space', [M.liveBlockIds(dest.rootPageId)[0], M.spaceOf(sub.childPageId), M.spaceOf(inner.childPageId)], [sub.blockId, dest.spaceId, dest.spaceId]);
  // A page that is gone: its title as text.
  const gone = M.pasteClipBlocks(dest.rootPageId, null, [{ type: 'page', text: '', indent: 0, subpage: { blockId: 'x', pageId: 'gone', title: '' } }, { type: 'page', text: '', indent: 0 }], 0);
  eq('pasteClipBlocks: a page that is gone → its title', gone.ids.map((id) => cell('blocks', id, 'text')), ['📄 Untitled', '📄 Untitled']);
  const titled = M.pasteClipBlocks(dest.rootPageId, null, [{ type: 'page', text: '', indent: 0, subpage: { blockId: 'x', pageId: 'gone', title: 'Old' } }, { type: 'text', text: '', indent: 0, subpage: { blockId: sub.blockId, pageId: sub.childPageId, title: '' } }], 0);
  eq('pasteClipBlocks: …with its title; a live page with no title links as Untitled', titled.ids.map((id) => cell('blocks', id, 'text')), ['📄 Old', `[Untitled](page:${sub.childPageId})`]);
  // A page block that was cut and then given another page is not "the cut page" any more.
  const stale = M.clipBlocks([sub.blockId]);
  M.trashBlocks([sub.blockId]);
  store.setCell('blocks', sub.blockId, 'childPageId', inner.childPageId);
  const notCut = M.pasteClipBlocks(dest.rootPageId, null, stale, 0);
  eq('pasteClipBlocks: a stale cut is pasted as a link', [notCut.asTitles, cell('blocks', sub.blockId, 'trashedAt') > 0], [1, true]);
  store.setCell('blocks', sub.blockId, 'childPageId', sub.childPageId);
  M.restoreBlock(sub.blockId);
  const notTrashed = M.pasteClipBlocks(dest.rootPageId, null, M.clipBlocks([sub.blockId]), 0);
  eq('pasteClipBlocks: a page that was copied, not cut, stays where it is', [notTrashed.asTitles, M.liveBlockIds(dest.rootPageId).includes(sub.blockId)], [1, true]);
}

// ---------- Trash ----------
{
  fresh();
  const s = abc();
  const t = abc();
  const sub = M.addSubpage(s.P, undefined, 'sub');
  const inSub = M.addBlock(sub.childPageId, undefined, { text: 'in sub' });
  M.trashBlock(sub.blockId);
  M.trashBlock(s.a);
  M.trashSpace(t.spaceId);
  M.emptyTrash();
  eq('emptyTrash: trashed blocks with their sub-pages, and trashed spaces, are gone',
    [store.hasRow('blocks', sub.blockId), store.hasRow('pages', sub.childPageId), store.hasRow('blocks', inSub), store.hasRow('blocks', s.a), store.hasRow('spaces', t.spaceId), store.hasRow('pages', t.P), store.hasRow('blocks', t.a)],
    [false, false, false, false, false, false, false]);
  eq('emptyTrash: live notes stay', [M.liveSpaceIds(), texts(s.P)], [[s.spaceId], ['b', 'c']]);
}

// ---------- tables ----------
{
  fresh();
  const { P } = abc();
  const t = M.addTableBlock(P, undefined, [['a', 'b'], ['c']]);
  eq('addTableBlock: rows × the widest row; header on by default', [M.tableText(t), cell('blocks', t, 'tableHeader')], [[['a', 'b'], ['c', '']], true]);
  eq('cellKey', M.cellKey('r', 'c'), 'r_c');
  const [r0, r1] = M.tableAxis(t, 'tableRows');
  const [c0, c1] = M.tableAxis(t, 'tableCols');
  const first = M.insertTableAxis(t, 'tableRows', null);
  const mid = M.insertTableAxis(t, 'tableRows', r0);
  const last = M.insertTableAxis(t, 'tableRows');
  const unknown = M.insertTableAxis(t, 'tableRows', 'nope');
  eq('insertTableAxis: null = first, an id = after it, undefined or unknown = last', M.tableAxis(t, 'tableRows'), [first, r0, mid, r1, last, unknown]);
  eq('the index agrees', indexes.getSliceRowIds(TABLE_ROWS, t), [first, r0, mid, r1, last, unknown]);
  eq('…for columns too', indexes.getSliceRowIds(TABLE_COLS, t), [c0, c1]);
  M.setCellText(t, mid, c1, 'm');
  eq('setCellText / getCellText', [M.getCellText(mid, c1), M.getCellText(mid, c0), cell('tableCells', M.cellKey(mid, c1), 'blockId')], ['m', '', t]);
  M.insertTableAxis(t, 'tableCols', c0);
  eq('deleteTableAxis: removes the row and its cells', [M.deleteTableAxis(t, 'tableRows', mid), M.tableAxis(t, 'tableRows').includes(mid), store.hasRow('tableCells', M.cellKey(mid, c1))], [true, false, false]);
  eq('deleteTableAxis: other cells stay', M.getCellText(r0, c1), 'b');
  eq('deleteTableAxis: a column and its cells', [M.deleteTableAxis(t, 'tableCols', c0), M.tableText(t)[1], store.hasRow('tableCells', M.cellKey(r0, c0))], [true, ['', 'b'], false]);
  const one = M.addTableBlock(P, undefined, [['only']]);
  eq('deleteTableAxis: the last row stays', [M.deleteTableAxis(one, 'tableRows', M.tableAxis(one, 'tableRows')[0]), M.tableText(one)], [false, [['only']]]);
  eq('deleteTableAxis: the last column stays', [M.deleteTableAxis(one, 'tableCols', M.tableAxis(one, 'tableCols')[0]), M.tableText(one)], [false, [['only']]]);
  eq('fillTable: empty → one cell', (() => { const x = M.addBlock(P, undefined, { type: 'table' }); M.fillTable(x, []); return M.tableText(x); })(), [['']]);
  M.setTableHeader(one, false);
  eq('tableMarkdown: without a header row', M.tableMarkdown(one), '|  |\n| --- |\n| only |');
  M.setTableHeader(one, true);
  eq('tableMarkdown: with one', M.tableMarkdown(one), '| only |\n| --- |');
  // No room between two rows: renumbered 1, 2, 3 …, the new one in place.
  const u = M.addTableBlock(P, undefined, [['1'], ['2']]);
  const [u0, u1] = M.tableAxis(u, 'tableRows');
  store.setCell('tableRows', u1, 'order', cell('tableRows', u0, 'order') + 1e-12);
  const between = M.insertTableAxis(u, 'tableRows', u0);
  eq('insertTableAxis: renumbered when there is no room', [M.tableAxis(u, 'tableRows'), M.tableAxis(u, 'tableRows').map((r) => cell('tableRows', r, 'order'))], [[u0, between, u1], [1, 1.5, 2]]);
  M.convertToTable(M.addBlock(P, undefined, { text: 'x' }));
  const conv = M.liveBlockIds(P).at(-1)!;
  eq('convertToTable: 3 × 3 with a header, text cleared', [cell('blocks', conv, 'type'), cell('blocks', conv, 'text'), M.tableText(conv), cell('blocks', conv, 'tableHeader')], ['table', '', [['', '', ''], ['', '', ''], ['', '', '']], true]);
  M.convertToTable('nope');
  eq('convertToTable: a missing block is not created', [store.hasRow('blocks', 'nope'), store.getRowIds('tableRows').filter((r) => cell('tableRows', r, 'blockId') === 'nope')], [false, []]);
  const c2 = M.addBlock(P, undefined, { text: 'y' });
  M.convertToTable(c2, [['a']], false);
  eq('convertToTable: given rows, no header', [M.tableText(c2), cell('blocks', c2, 'tableHeader')], [[['a']], false]);
  M.deleteTableData(c2);
  eq('deleteTableData: only that table', [M.tableAxis(c2, 'tableRows'), M.tableText(u).length], [[], 3]);
}

// ---------- sub-pages ----------
{
  fresh();
  const { spaceId, P, a } = abc();
  const s = M.addSubpage(P, a);
  eq('addSubpage: a page block after the block, a page owned by it in the space', [M.liveBlockIds(P)[1], cell('blocks', s.blockId, 'type'), cell('blocks', s.blockId, 'childPageId'), M.getPage(s.childPageId)?.parentBlockId, M.spaceOf(s.childPageId), M.getPage(s.childPageId)?.title], [s.blockId, 'page', s.childPageId, s.blockId, spaceId, '']);
  const page = M.convertToSubpage(a);
  eq('convertToSubpage: the block becomes its owner, text cleared', [cell('blocks', a, 'type'), cell('blocks', a, 'text'), cell('blocks', a, 'childPageId'), M.getPage(page)?.parentBlockId, M.spaceOf(page), M.getPage(page)?.title], ['page', '', page, a, spaceId, '']);
  eq('convertToSubpage: a missing block', [M.convertToSubpage('nope', 't'), store.getRowIds('pages').some((p) => cell('pages', p, 'parentBlockId') === 'nope')], ['', false]);
}

// ---------- store indexes (sidebar tree, To-dos, tables) ----------
{
  fresh();
  const { P, a } = abc();
  const t1 = M.addBlock(P, undefined, { type: 'task', text: 't1' });
  M.addBlock(P, null, { type: 'task', text: 't2' });
  M.addBlock(P, undefined, { type: 'todo', text: 'checkbox' });
  const s = M.addSubpage(P, null, 's');
  const s2 = M.addSubpage(P, undefined, 's2');
  eq('index: live blocks of a page, in order', indexes.getSliceRowIds(LIVE_BLOCKS, P), M.liveBlockIds(P));
  eq('index: sub-page blocks of a page, in order', indexes.getSliceRowIds(PAGE_LINKS, P), [s.blockId, s2.blockId]);
  M.trashBlock(t1);
  M.trashBlock(s2.blockId);
  eq('index: trashed blocks and sub-pages leave', [indexes.getSliceRowIds(LIVE_BLOCKS, P).includes(t1), indexes.getSliceRowIds(PAGE_LINKS, P)], [false, [s.blockId]]);
  eq('index: nothing filed under the "none" key', [indexes.getSliceRowIds(LIVE_BLOCKS, ''), indexes.getSliceRowIds(PAGE_LINKS, '')], [[], []]);
  void a;
  // withoutUndo: marks the transaction as housekeeping while it runs, and the next finished one as not undoable.
  undoSkip.next = false;
  let during = false;
  withoutUndo(() => {
    during = isHousekeeping();
  });
  eq('withoutUndo: housekeeping while it runs, not after', [during, isHousekeeping(), undoSkip.next], [true, false, true]);
  undoSkip.next = false;
  try {
    withoutUndo(() => {
      throw new Error('x');
    });
  } catch {}
  eq('withoutUndo: not housekeeping after a throw', isHousekeeping(), false);
  undoSkip.next = false;
}

// ---------- first run ----------
{
  fresh();
  const seed = seedFirstRun()!;
  eq('sync status: off until sync starts, no detail', [statusStore.getValue('status'), statusStore.getValue('detail')], ['off', '']);
  setSyncStatus('refused', 'bad key');
  setSyncStatus('synced');
  eq('sync status: a new status clears the old detail', [statusStore.getValue('status'), statusStore.getValue('detail')], ['synced', '']);
  setSyncStatus('off');
  eq('seedFirstRun: pristine, remembers the seed', [localStore.getValue('pristine'), localStore.getValue('seedSpaceId')], [true, seed]);
  localStore.setValue('keep', 'me');
  eq('seedFirstRun: not again', [seedFirstRun(), localStore.getValue('seedSpaceId')], [undefined, seed]);
  const stop = watchFirstEdit();
  withoutUndo(() => store.setCell('spaces', seed, 'color', 'blue'));
  eq('watchFirstEdit: housekeeping is not an edit', localStore.getValue('pristine'), true);
  stop();
  M.createSpace('mine');
  eq('watchFirstEdit: stopped → edits no longer counted', localStore.getValue('pristine'), true);
  const s2 = watchFirstEdit();
  localStore.setValue('pristine', false);
  M.createSpace('again');
  eq('watchFirstEdit: an edit with pristine already off leaves it', localStore.getValue('pristine'), false);
  s2();
  // Dropping the seed: trashed, the bookkeeping cleared, other device-local values kept.
  fresh();
  const sd = seedFirstRun()!;
  localStore.setValue('keep', 'me');
  M.createSpace('acct');
  localStore.setValue('pristine', true);
  eq('dropPristineSeed', [dropPristineSeed(), localStore.getValue('pristine'), localStore.getValue('seedSpaceId'), localStore.getValue('keep'), !!cell('spaces', sd, 'trashedAt')], [true, false, '', 'me', true]);
  fresh();
  const sd2 = seedFirstRun()!;
  M.createSpace('acct');
  localStore.setValue('pristine', true);
  M.trashSpace(sd2);
  eq('dropPristineSeed: a seed already trashed is left alone', [dropPristineSeed(), localStore.getValue('seedSpaceId')], [false, sd2]);
  fresh();
  M.createSpace('acct');
  localStore.setValues({ pristine: true, seedSpaceId: '' });
  eq('dropPristineSeed: no seed recorded', dropPristineSeed(), false);
  // The welcome space: a root page with a to-do due today, a sub-page with a block, and a code block.
  fresh();
  const w = M.seedIfEmpty()!;
  const root = cell('spaces', w, 'rootPageId');
  const types = M.liveBlockIds(root).map((id) => [cell('blocks', id, 'type'), cell('blocks', id, 'indent')]);
  eq('seedIfEmpty: the welcome page\'s blocks', types, [['h1', 0], ['text', 0], ['text', 0], ['task', 0], ['todo', 0], ['bullet', 0], ['bullet', 1], ['page', 0], ['code', 0]]);
  const sub = M.childPages(root)[0];
  eq('seedIfEmpty: titles, the sub-page has a block, the code is JavaScript, every block has text',
    [M.getPage(root)?.title, M.getPage(sub)?.title, M.liveBlockIds(sub).length, cell('blocks', M.liveBlockIds(root)[8], 'lang'), M.liveBlockIds(root).filter((id) => cell('blocks', id, 'type') !== 'page').every((id) => cell('blocks', id, 'text'))],
    ['My Space', 'Getting started', 1, 'js', true]);
  eq('seedIfEmpty: the to-do is due today', cell('blocks', M.liveBlockIds(root)[3], 'due'), (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })());
  eq('seedIfEmpty: not over existing data', M.seedIfEmpty(), undefined);
}

// ---------- tree checks and repairs, one break at a time ----------
{
  /** A clean tree: space S (root R) with a sub-page A (block a) holding sub-page B (block b), a table T on R. */
  const base = () => {
    fresh();
    const s = M.createSpace('S');
    const R = s.rootPageId;
    const x = M.addBlock(R, undefined, { text: 'x' });
    const A = M.addSubpage(R, undefined, 'A');
    const Bp = M.addSubpage(A.childPageId, undefined, 'B');
    const inB = M.addBlock(Bp.childPageId, undefined, { text: 'in B' });
    const T = M.addTableBlock(R, undefined, [['1']]);
    return { S: s.spaceId, R, x, A, Bp, inB, T };
  };
  /** Break the tree one way: treeNeedsRepair notices it, repairTree fixes it in `fixes` fixes, after that all is well. */
  type T = ReturnType<typeof base>;
  const breaks = (name: string, brk: (t: T) => void, fixes: number, check?: (t: T) => unknown, want?: unknown | ((t: T) => unknown)) => {
    const t = base();
    eq(`${name}: a clean tree needs no repair`, M.treeNeedsRepair(), false);
    brk(t);
    eq(`${name}: noticed`, M.treeNeedsRepair(), true);
    eq(`${name}: fixes`, M.repairTree(), fixes);
    eq(`${name}: then nothing to repair`, [M.treeNeedsRepair(), M.repairTree()], [false, 0]);
    if (check) eq(`${name}: result`, check(t), typeof want === 'function' ? want(t) : want);
  };
  breaks('a space without a root page id', (t) => store.setCell('spaces', t.S, 'rootPageId', ''), 5,
    (t) => [store.hasRow('spaces', t.S), M.liveSpaceIds().map((s) => M.getPage(cell('spaces', s, 'rootPageId'))?.title), M.pagePath(t.R).length, texts(t.R)], [false, ['Recovered'], 2, ['x', '', '']]);
  breaks('a space whose root page is gone', (t) => store.delRow('pages', t.R), 1, (t) => [M.getPage(t.R)?.parentBlockId, M.spaceOf(t.R), M.isPageAlive(t.A.childPageId), texts(t.R)[0]], (t: T) => ['', t.S, true, 'x']);
  breaks('a root page with a parent', (t) => store.setCell('pages', t.R, 'parentBlockId', t.x), 1, (t) => M.getPage(t.R)?.parentBlockId, '');
  breaks('a block whose page is gone', (t) => store.delRow('pages', t.Bp.childPageId), 3,
    (t) => [M.isPageAlive(cell('blocks', t.inB, 'pageId')), M.getPage(cell('blocks', t.inB, 'pageId'))?.title, cell('blocks', t.Bp.blockId, 'type'), cell('blocks', t.Bp.blockId, 'childPageId')], [true, 'Recovered blocks', 'text', '']);
  breaks('a page block without a page id', (t) => store.setCell('blocks', t.A.blockId, 'childPageId', ''), 2,
    (t) => [cell('blocks', t.A.blockId, 'type'), M.isPageAlive(t.A.childPageId), cell('pages', t.A.childPageId, 'parentBlockId')], (t: T) => ['text', true, `${t.A.childPageId}-owner`]);
  breaks('a text block that owns a page', (t) => store.setCell('blocks', t.A.blockId, 'type', 'text'), 1, (t) => cell('blocks', t.A.blockId, 'type'), 'page');
  breaks('a second page block for the same page', (t) => store.setRow('blocks', 'dup', { pageId: t.R, type: 'page', childPageId: t.A.childPageId, order: 50, indent: 0 }), 1,
    () => store.hasRow('blocks', 'dup'), false);
  breaks('a text block pointing at a page it does not own', (t) => store.setRow('blocks', 'dup', { pageId: t.R, type: 'text', text: 'keep me', childPageId: t.A.childPageId, order: 50, indent: 0 }), 1,
    () => [cell('blocks', 'dup', 'text'), cell('blocks', 'dup', 'childPageId')], ['keep me', '']);
  breaks('a page whose owner points elsewhere (two devices made the same block a page)', (t) => {
    store.setRow('pages', 'twin', { spaceId: t.S, parentBlockId: t.x, title: 'twin' });
    store.setPartialRow('blocks', t.x, { type: 'page', childPageId: 'twin' });
    store.setRow('pages', 'mine', { spaceId: t.S, parentBlockId: t.x, title: 'mine' });
  }, 1, (t) => [cell('pages', 'mine', 'parentBlockId'), M.liveBlockIds(t.R).indexOf(`mine-owner`) - M.liveBlockIds(t.R).indexOf(t.x), M.isPageAlive('twin')], ['mine-owner', 1, true]);
  breaks('a page whose owner block is gone', (t) => store.delRow('blocks', t.Bp.blockId), 1,
    (t) => [cell('pages', t.Bp.childPageId, 'parentBlockId'), cell('blocks', `${t.Bp.childPageId}-owner`, 'pageId'), M.liveBlockIds(t.R).at(-1)], (t: T) => [`${t.Bp.childPageId}-owner`, t.R, `${t.Bp.childPageId}-owner`]);
  breaks('…and the derived id is taken', (t) => {
    store.delRow('blocks', t.Bp.blockId);
    store.setRow('blocks', `${t.Bp.childPageId}-owner`, { pageId: t.R, type: 'text', text: 'taken', order: 99, indent: 0 });
  }, 1, (t) => [cell('pages', t.Bp.childPageId, 'parentBlockId'), cell('blocks', `${t.Bp.childPageId}-owner`, 'text')], (t: T) => [`${t.Bp.childPageId}-owner-2`, 'taken']);
  breaks('a page whose owner points elsewhere, with another page block for it in the Trash', (t) => {
    store.setRow('blocks', 'old', { pageId: t.R, type: 'page', childPageId: t.Bp.childPageId, order: 98, indent: 0, trashedAt: 5 });
    store.setRow('blocks', 'live', { pageId: t.R, type: 'page', childPageId: t.Bp.childPageId, order: 99, indent: 0 });
    store.delRow('blocks', t.Bp.blockId);
  }, 2, (t) => [cell('pages', t.Bp.childPageId, 'parentBlockId'), store.hasRow('blocks', 'old')], ['live', false]);
  breaks('…the first by id when none is trashed', (t) => {
    store.setRow('blocks', 'z2', { pageId: t.R, type: 'page', childPageId: t.Bp.childPageId, order: 98, indent: 0 });
    store.setRow('blocks', 'z1', { pageId: t.R, type: 'page', childPageId: t.Bp.childPageId, order: 99, indent: 0 });
    store.delRow('blocks', t.Bp.blockId);
  }, 2, (t) => [cell('pages', t.Bp.childPageId, 'parentBlockId'), store.hasRow('blocks', 'z2')], ['z1', false]);
  breaks('a loose page (no parent, not a root)', (t) => store.setRow('pages', 'loose', { spaceId: t.S, parentBlockId: '', title: 'loose' }), 1,
    (t) => [cell('blocks', cell('pages', 'loose', 'parentBlockId'), 'pageId'), M.isPageAlive('loose')], (t: T) => [t.R, true]);
  breaks('a loose page of a second space goes to that space\'s root', (t) => {
    const other = M.createSpace('Other');
    store.setRow('pages', 'loose', { spaceId: other.spaceId, parentBlockId: '', title: 'loose' });
  }, 1, (t) => [cell('blocks', cell('pages', 'loose', 'parentBlockId'), 'pageId') === t.R, M.isPageAlive('loose')], [false, true]);
  breaks('…and the derived id and the next one are taken', (t) => {
    store.delRow('blocks', t.Bp.blockId);
    store.setRow('blocks', `${t.Bp.childPageId}-owner`, { pageId: t.R, type: 'text', text: 'taken', order: 99, indent: 0 });
    store.setRow('blocks', `${t.Bp.childPageId}-owner-2`, { pageId: t.R, type: 'text', text: 'taken too', order: 100, indent: 0 });
  }, 1, (t) => cell('pages', t.Bp.childPageId, 'parentBlockId'), (t: T) => `${t.Bp.childPageId}-owner-3`);
  breaks('a loose page of a space that is gone', (t) => store.setRow('pages', 'loose', { spaceId: 'gone', parentBlockId: '', title: 'loose' }), 2,
    (t) => [cell('blocks', cell('pages', 'loose', 'parentBlockId'), 'pageId'), M.spaceOf('loose')], (t: T) => [t.R, t.S]);
  breaks('a page in the wrong space', (t) => store.setCell('pages', t.Bp.childPageId, 'spaceId', 'other'), 1, (t) => M.spaceOf(t.Bp.childPageId), (t: T) => t.S);
  breaks('a cycle (two pages moved into each other)', (t) => store.setCell('blocks', t.A.blockId, 'pageId', t.Bp.childPageId), 1,
    (t) => [cell('blocks', t.A.blockId, 'pageId'), M.isPageAlive(t.A.childPageId), M.isPageAlive(t.Bp.childPageId)], (t: T) => [t.R, true, true]);
  breaks('two live blocks with the same order', (t) => store.setCell('blocks', t.x, 'order', cell('blocks', t.A.blockId, 'order')), 1,
    (t) => new Set(M.liveBlockIds(t.R).map((id) => cell('blocks', id, 'order'))).size, 3);
  breaks('table rows of a block that is gone', (t) => store.delRow('blocks', t.T), 3, () => [store.getRowCount('tableRows'), store.getRowCount('tableCols'), store.getRowCount('tableCells')], [0, 0, 0]);
  breaks('a table without rows', (t) => store.delRow('tableRows', M.tableAxis(t.T, 'tableRows')[0]), 1, (t) => M.tableAxis(t.T, 'tableRows').length, 1);
  breaks('a table without columns', (t) => store.delRow('tableCols', M.tableAxis(t.T, 'tableCols')[0]), 1, (t) => M.tableAxis(t.T, 'tableCols').length, 1);
  // Equal orders of a trashed block don't matter (it is restored next to it).
  {
    const t = base();
    M.trashBlock(t.x);
    store.setCell('blocks', t.x, 'order', cell('blocks', t.A.blockId, 'order'));
    eq('a trashed block sharing an order needs no repair', [M.treeNeedsRepair(), M.repairTree()], [false, 0]);
  }
  // Blocks of vanished pages go to one "Recovered blocks" page, in their order, at the end of the first live space.
  {
    const t = base();
    const s2 = M.createSpace('Second');
    M.trashSpace(t.S);
    store.setRow('blocks', 'l2', { pageId: 'vanished', type: 'text', text: 'two', order: 2, indent: 3 });
    store.setRow('blocks', 'l1', { pageId: 'vanished', type: 'text', text: 'one', order: 1, indent: 0 });
    eq('recovered: fixes (2 blocks, the new page\'s space)', M.repairTree(), 3);
    eq('recovered: one page in the first live space, blocks in order, indent 0', [M.pagePath('recoveredBlocksPage'), texts('recoveredBlocksPage'), cell('blocks', 'l2', 'indent')], [[s2.rootPageId, 'recoveredBlocksPage'], ['one', 'two'], 0]);
    store.setRow('blocks', 'l3', { pageId: 'vanished2', type: 'text', text: 'three', order: 1, indent: 0 });
    eq('recovered: later ones join the same page', [M.repairTree(), texts('recoveredBlocksPage')], [1, ['one', 'two', 'three']]);
    store.delRow('blocks', 'recoveredBlocksOwner');
    store.setRow('blocks', 'l4', { pageId: 'vanished3', type: 'text', text: 'four', order: 1, indent: 0 });
    M.repairTree();
    eq('recovered: the page gets its owner back', [M.isPageAlive('recoveredBlocksPage'), texts('recoveredBlocksPage')], [true, ['one', 'two', 'three', 'four']]);
  }
  // No space at all: a "Recovered" space is made for what is left.
  {
    fresh();
    store.setRow('pages', 'p', { spaceId: 'gone', parentBlockId: '', title: 'p' });
    store.setRow('blocks', 'b', { pageId: 'p', type: 'text', text: 'kept', order: 1, indent: 0 });
    M.repairTree();
    const sp = M.liveSpaceIds();
    eq('no spaces: a "Recovered" space takes the page', [sp.length, M.getPage(cell('spaces', sp[0], 'rootPageId'))?.title, M.isPageAlive('p'), texts('p')], [1, 'Recovered', true, ['kept']]);
  }
  // Only trashed spaces: the page goes to the first of them (nothing new is made).
  {
    const t = base();
    M.trashSpace(t.S);
    store.setRow('pages', 'loose', { spaceId: 'gone', parentBlockId: '', title: 'loose' });
    M.repairTree();
    eq('only trashed spaces: the first one takes it', [M.liveSpaceIds(), M.pagePath('loose')[0], store.getRowCount('spaces')], [[], t.R, 1]);
  }
}

// ---------- backups ----------
const ioCalls: string[] = [];
(globalThis as any).__backupIO = {
  saveSafetyBackup: async (bytes: Uint8Array, name: string) => {
    ioCalls.push(`safety ${name.replace(/\d/g, '#')}`);
    return (globalThis as any).__safetyResult ?? { ok: true, location: 'safety.zip' };
  },
  writeToBackupFolder: async (bytes: Uint8Array, name: string) => {
    ioCalls.push(`auto ${name.replace(/\d/g, '#')} ${bytes.length > 0}`);
    return (globalThis as any).__writeResult ?? { ok: true, location: 'folder/x.zip' };
  },
  exportFile: async (bytes: Uint8Array, name: string) => {
    ioCalls.push(`export ${name.replace(/\d/g, '#')}`);
    return { ok: true, location: 'exported' };
  },
  backupFolderReady: async () => (globalThis as any).__folderReady ?? true,
  collectImages: async () => (globalThis as any).__images ?? {},
  pickFile: async () => (globalThis as any).__picked ?? null,
};
{
  fresh();
  const { P } = abc();
  const created = await B.createBackup();
  eq('createBackup: every table, the magic, the format', [Object.keys(created.tables), created.app, created.format, 'images' in created], [['spaces', 'pages', 'blocks', 'tableRows', 'tableCols', 'tableCells', 'feedback'], 'notit', 1, false]);
  (globalThis as any).__images = { 'images/a.png': 'AAAA' };
  eq('createBackup: images when there are some', (await B.createBackup()).images, { 'images/a.png': 'AAAA' });
  delete (globalThis as any).__images;
  const summary = B.parseBackup(JSON.stringify({ ...created, tables: {
    spaces: { s: { rootPageId: 'r', order: 1, trashedAt: 0 }, t: { rootPageId: 'r2', order: 2, trashedAt: 5 }, u: { rootPageId: 'r3', order: 3, trashedAt: 0 } },
    pages: { r: { spaceId: 's', parentBlockId: '', title: 'S' }, r2: { spaceId: 't', parentBlockId: '', title: 'T' }, r3: { spaceId: 'u', parentBlockId: '', title: '' } },
    blocks: { b: { pageId: 'r', type: 'text', text: 'x', order: 1, indent: 0 } },
    feedback: { f: { title: 'x' } },
  }, images: { a: 'x' } }));
  eq('summary: live spaces by title (Untitled when empty), counts', summary.ok && summary.summary, {
    createdAt: created.createdAt, spaces: ['S', 'Untitled'], pages: 3, blocks: 1, feedback: 1, images: 1, skipped: 0,
  });
  const bare = B.parseBackup(JSON.stringify({ app: 'notit', format: 1, tables: { spaces: { s: { rootPageId: 'r' } }, pages: { r: { spaceId: 's' } } } }));
  eq('summary: tables left out count as empty', bare.ok && bare.summary, { createdAt: '', spaces: ['Untitled'], pages: 1, blocks: 0, feedback: 0, images: 0, skipped: 0 });

  // parseBackup: what is refused, what is repaired, what is kept
  const doc = (tables: object, extra: object = {}) => JSON.stringify({ app: 'notit', format: 1, createdAt: 'when', tables, ...extra });
  const space = { s: { rootPageId: 'r', order: 1, trashedAt: 0 } };
  const root = { r: { spaceId: 's', parentBlockId: '', title: 'R' } };
  const ok = (text: string) => {
    const r = B.parseBackup(text);
    return r.ok ? r : (console.log('  (refused: ' + r.error + ')'), null);
  };
  eq('parseBackup: not JSON', B.parseBackup('{'), { ok: false, error: 'This file is not valid JSON.' });
  eq('parseBackup: another app', B.parseBackup('{"app":"x","format":1,"tables":{}}'), { ok: false, error: 'This is not a Notit backup.' });
  eq('parseBackup: format not a number', B.parseBackup('{"app":"notit","format":"1","tables":{"spaces":{}}}').ok, false);
  eq('parseBackup: a table that is not an object', B.parseBackup(doc({ spaces: space, pages: [] })), { ok: false, error: 'The backup\'s "pages" data is damaged.' });
  eq('parseBackup: no spaces', B.parseBackup(doc({ pages: root })), { ok: false, error: 'This backup contains no spaces – nothing to import.' });
  const good = ok(doc({ spaces: space, pages: root }, { images: { 'images/a': 'AA', bad: 5 } }))!;
  eq('parseBackup: createdAt, images (strings only), the magic', [good.backup.createdAt, good.backup.images, good.backup.app], ['when', { 'images/a': 'AA' }, 'notit']);
  // Backups made before the app was called Notit (Simple Notes; Blau Notes test builds) still import.
  const magic = (app: unknown) => { const r = B.parseBackup(JSON.stringify({ app, format: 1, tables: { spaces: space, pages: root } })); return r.ok ? r.backup.app : r.error; };
  eq('parseBackup: old backup names accepted, read as notit; other names refused', ['notit', 'simple-notes', 'blau-notes', 'notes-app', 'Notit', undefined].map(magic),
    ['notit', 'notit', 'notit', ...Array(3).fill('This is not a Notit backup.')]);
  eq('parseBackup: no createdAt → empty; no images → none', (() => { const r = ok(JSON.stringify({ app: 'notit', format: 1, createdAt: 5, tables: { spaces: space, pages: root } }))!; return [r.backup.createdAt, 'images' in r.backup]; })(), ['', false]);
  const fixed = ok(doc({
    spaces: { s: { rootPageId: 'r', order: 'x', trashedAt: 'y', primaryAt: 'z' }, s2: { rootPageId: 'r', order: 2, trashedAt: 3, primaryAt: 4 } },
    pages: { r: { spaceId: 's', parentBlockId: 5, title: 6 }, noSpace: { spaceId: 1, title: 'x' }, ok: { spaceId: 's', parentBlockId: 'b', title: 'ok' } },
    blocks: {
      b: { pageId: 'r', type: 'page', childPageId: 'ok', text: 7, order: 1, indent: 2.6, lang: 5 },
      c: { pageId: 'r', type: 'code', text: 'c', order: 2, indent: -3, lang: 'ts', due: '2026-12-08', childPageId: 9 },
      d: { pageId: 'r', type: 'task', text: 'd', order: 'NaN', indent: 'x', due: '2026-12-08' },
    },
    tableRows: { tr: { blockId: 'c', order: 'x' }, tr2: { blockId: 'gone', order: 1 } },
    tableCols: { tc: { blockId: 'c', order: 1 } },
    tableCells: {
      tr_tc: { blockId: 'c', rowId: 'tr', colId: 'tc', text: 'cell' },
      noText: { blockId: 'c', rowId: 'tr', colId: 'tc' },
      badText: { blockId: 'c', rowId: 'tr', colId: 'tc', text: 5 },
      noRow: { blockId: 'c', rowId: 'tr2', colId: 'tc', text: 'x' },
      noCol: { blockId: 'c', rowId: 'tr', colId: 'nope', text: 'x' },
      noBlock: { blockId: 5, rowId: 'tr', colId: 'tc', text: 'x' },
    },
  }))!;
  const tb = fixed.backup.tables;
  eq('parseBackup: spaces repaired', [tb.spaces!.s, tb.spaces!.s2], [{ rootPageId: 'r', order: 0, trashedAt: 0 }, { rootPageId: 'r', order: 2, trashedAt: 3, primaryAt: 4 }]);
  eq('parseBackup: pages repaired, a page without a space left out', [tb.pages!.r, 'noSpace' in tb.pages!], [{ spaceId: 's', parentBlockId: '', title: '' }, false]);
  eq('parseBackup: blocks repaired', [tb.blocks!.b, tb.blocks!.c, tb.blocks!.d], [
    { pageId: 'r', type: 'page', childPageId: 'ok', text: '', order: 1, indent: 3, lang: '' },
    { pageId: 'r', type: 'code', text: 'c', order: 2, indent: 0, lang: 'ts', due: '2026-12-08', childPageId: '' },
    { pageId: 'r', type: 'task', text: 'd', order: 0, indent: 0, due: '2026-12-08' },
  ]);
  eq('parseBackup: table rows / columns / cells', [tb.tableRows, tb.tableCols, Object.keys(tb.tableCells!)], [{ tr: { blockId: 'c', order: 0 } }, { tc: { blockId: 'c', order: 1 } }, ['tr_tc', 'noText']]);
  eq('parseBackup: skipped count', fixed.summary.skipped, 1 + 1 + 4);
  const legacy = ok(JSON.stringify({ app: 'simple-notes', format: 1, tables: { spaces: space, pages: root, feedback: { f: { title: 't' } }, unknown: { x: {} } } }))!;
  eq('parseBackup: old name accepted, legacy feedback kept, unknown tables ignored', [legacy.summary.feedback, 'unknown' in legacy.backup.tables], [1, false]);

  // importBackup: merge adds and keeps the newer row; replace saves a safety backup first and makes it exactly the backup.
  fresh();
  const s = abc();
  ioCalls.length = 0;
  const snap = JSON.parse(JSON.stringify(await B.createBackup())) as B.Backup;
  M.updateBlock(s.a, { text: 'newer here' });
  const ver = cell('blocks', s.a, 'updatedAt');
  snap.tables.blocks![s.b] = { ...snap.tables.blocks![s.b], text: 'newer in backup', updatedAt: ver + 1000 };
  snap.tables.blocks![s.a] = { ...snap.tables.blocks![s.a], text: 'same age', updatedAt: ver };
  snap.tables.blocks!.added = { pageId: s.P, type: 'text', text: 'only in backup', order: 99, indent: 0, createdAt: 1 };
  M.addBlock(s.P, undefined, { text: 'only here' });
  localStore.setValue('pristine', true);
  const merged = await B.importBackup(JSON.parse(JSON.stringify(snap)), 'merge');
  eq('merge: counts, no safety backup', [merged, ioCalls], [{ added: 1, updated: 1, safetyBackup: undefined }, []]);
  eq('merge: newer rows win, an equal age keeps this device\'s, nothing here is lost', texts(s.P), ['newer here', 'newer in backup', 'c', 'only here', 'only in backup']);
  eq('merge: an import is an edit (not a pristine device any more)', localStore.getValue('pristine'), false);
  const replaced = await B.importBackup(JSON.parse(JSON.stringify(snap)), 'replace');
  eq('replace: a safety backup first', [replaced.safetyBackup, ioCalls], ['safety.zip', ['safety notit-My-notes-before-import-####-##-##-######.zip']]);
  eq('replace: exactly the backup', [texts(s.P), replaced.added], [['same age', 'newer in backup', 'c', 'only in backup'], store.getRowCount('spaces') + store.getRowCount('pages') + store.getRowCount('blocks')]);
  (globalThis as any).__safetyResult = { ok: false, reason: 'disk full' };
  let error = '';
  await B.importBackup(JSON.parse(JSON.stringify(snap)), 'replace').catch((e) => (error = e.message));
  delete (globalThis as any).__safetyResult;
  eq('replace: no safety backup → nothing changed', [error, texts(s.P)], ['Could not save a backup of the current notes first (disk full). Nothing was changed.', ['same age', 'newer in backup', 'c', 'only in backup']]);
  // createdAt counts when there is no updatedAt.
  fresh();
  const s2 = M.createSpace('two');
  const older = JSON.parse(JSON.stringify(await B.createBackup())) as B.Backup;
  older.tables.pages![s2.rootPageId] = { ...older.tables.pages![s2.rootPageId], title: 'from backup', updatedAt: 0, createdAt: Date.now() + 5000 } as any;
  delete (older.tables.pages![s2.rootPageId] as any).updatedAt;
  eq('merge: a row without updatedAt is as new as its createdAt', [(await B.importBackup(older, 'merge')).updated, M.getPage(s2.rootPageId)?.title], [1, 'from backup']);
  const star = JSON.parse(JSON.stringify(await B.createBackup())) as B.Backup;
  star.tables.spaces![s2.spaceId] = { ...star.tables.spaces![s2.spaceId], primaryAt: 5 };
  eq('merge: a later star counts as an update', (await B.importBackup(JSON.parse(JSON.stringify(star)), 'merge')).updated, 1);
  eq('merge: the same star again is no update', (await B.importBackup(JSON.parse(JSON.stringify(star)), 'merge')).updated, 0);
  eq('merge: a star on a page row is not a space star', await (async () => {
    const b = JSON.parse(JSON.stringify(await B.createBackup())) as B.Backup;
    (b.tables.pages![s2.rootPageId] as any).primaryAt = 9;
    return (await B.importBackup(b, 'merge')).updated;
  })(), 0);

  // Export and automatic backups
  fresh();
  abc();
  ioCalls.length = 0;
  eq('exportBackup: a manual backup file', [await B.exportBackup(), ioCalls], [{ ok: true, location: 'exported' }, ['export notit-My-notes-manual-####-##-##-######.zip']]);
  ioCalls.length = 0;
  deviceStore.setValue('backupDue', true);
  eq('backUpNow: written to the folder and remembered', [await B.backUpNow(), ioCalls, deviceStore.getValue('lastBackupLocation'), deviceStore.getValue('lastAutoDay'), deviceStore.getValue('backupDue'), typeof deviceStore.getValue('lastBackupAt')],
    [{ ok: true, location: 'folder/x.zip' }, ['auto notit-My-notes-auto-####-##-##-######.zip true'], 'folder/x.zip', B.backupFileName('auto').slice('notit-My-notes-auto-'.length, 'notit-My-notes-auto-'.length + 10), false, 'number']);
  (globalThis as any).__writeResult = { ok: false, reason: 'gone' };
  deviceStore.delValue('lastAutoDay');
  eq('backUpNow: a failed write leaves it due', [await B.backUpNow(), deviceStore.getValue('backupDue'), deviceStore.getValue('lastAutoDay')], [{ ok: false, reason: 'gone' }, true, undefined]);
  delete (globalThis as any).__writeResult;

  const setKind = (globalThis as any).__setBackupFolderKind as (k: string) => void;
  eq('autoBackupOn: phones (fixed folder) on unless switched off', [B.autoBackupOn(undefined), B.autoBackupOn(true), B.autoBackupOn(false)], [true, true, false]);
  setKind('browser');
  eq('autoBackupOn: a chosen folder only when switched on', [B.autoBackupOn(undefined), B.autoBackupOn(true), B.autoBackupOn('yes')], [false, true, false]);
  setKind('none');
  eq('autoBackupOn: nowhere to write → off', B.autoBackupOn(true), false);
  setKind('fixed');
  deviceStore.delValue('autoBackup');
  eq('autoBackupOn: reads the setting', [B.autoBackupOn(), (deviceStore.setValue('autoBackup', false), B.autoBackupOn())], [true, false]);
  deviceStore.delValue('autoBackup');

  const daily = async () => {
    ioCalls.length = 0;
    await B.runDailyBackup();
    return ioCalls.length;
  };
  deviceStore.delValue('lastAutoDay');
  deviceStore.setValue('backupDue', false);
  eq('daily backup: written once a day', [await daily(), await daily()], [1, 0]);
  deviceStore.delValue('lastAutoDay');
  deviceStore.setValue('autoBackup', false);
  eq('daily backup: not when switched off', await daily(), 0);
  deviceStore.delValue('autoBackup');
  (globalThis as any).__folderReady = false;
  eq('daily backup: folder not ready → due, nothing written', [await daily(), deviceStore.getValue('backupDue')], [0, true]);
  delete (globalThis as any).__folderReady;
  deviceStore.setValue('backupDue', false);
  (globalThis as any).__backupIO.writeToBackupFolder = async () => { throw new Error('crash'); };
  console.warn = () => {};
  await B.runDailyBackup();
  eq('daily backup: a crash while writing → due', deviceStore.getValue('backupDue'), true);
  (globalThis as any).__backupIO.writeToBackupFolder = async (bytes: Uint8Array, name: string) => { ioCalls.push(`auto ${name}`); return { ok: true, location: 'f' }; };
  fresh();
  eq('daily backup: nothing to back up on an empty device', await daily(), 0);
  abc();
  deviceStore.delValue('lastAutoDay');
  ioCalls.length = 0;
  await Promise.all([B.runDailyBackup(), B.runDailyBackup()]);
  eq('daily backup: two checks at once write one backup', ioCalls.length, 1);
  deviceStore.delValue('lastAutoDay');
  eq('daily backup: and a later check runs again', await daily(), 1);

  eq('pickBackupText: cancelled', await B.pickBackupText(), null);
  (globalThis as any).__backupIO.pickFile = async () => zipBackup('{"x":1}');
  eq('pickBackupText: the JSON inside the zip', await B.pickBackupText(), '{"x":1}');
  eq('backupFileName', B.backupFileName('manual', new Date(2026, 0, 2, 3, 4, 5)), 'notit-My-notes-manual-2026-01-02-030405.zip');
  eq('backupFileName: zero-padded', B.backupFileName('auto', new Date(2026, 8, 9, 10, 11, 12)), 'notit-My-notes-auto-2026-09-09-101112.zip');
}

if (fails) {
  console.log(`\n${fails} FAILED`);
  process.exit(1);
}
console.log('\nall passed');
