import { codeLang } from '@/lib/codeLangs';
import { isDateKey, todayKey } from '@/lib/dueDate';
import { newId } from '@/lib/id';
import { linkMarkdown, linksToPage, matchScore, pageHref } from '@/lib/links';
import { SPACE_COLOR_IDS, SpaceColor } from '@/ui/spaceColors';
import { compareOrder, MIN_GAP, orderBetween as between, toOrder } from './order';
import { LIVE_BLOCKS, indexes, store, withoutUndo } from './store';
import { deleteTableData, fillTable, insertTableAxis, tableAxis, tableText } from './tables';

export * from './tables';
export { pageHref, wrapLink } from '@/lib/links';

export type BlockType =
  | 'text'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'bullet'
  | 'numbered'
  | 'todo' // "Checkbox" – lives only on its page
  | 'task' // "To-do" – also listed in the global To-dos view, can have a due date
  | 'quote'
  | 'code'
  | 'divider'
  | 'image'
  | 'table' // rows × columns of inline-Markdown cells (src/data/tables.ts)
  | 'page'; // sub-page

export type Block = {
  pageId: string;
  type: BlockType;
  text: string;
  checked: boolean;
  /** to-do ('task'): due date 'YYYY-MM-DD' (no time, timezone-stable), '' = none (src/lib/dueDate.ts). */
  due: string;
  /** code: language id ('ts', 'html', … – src/lib/codeLangs.ts), '' = plain text. */
  lang: string;
  indent: number;
  order: number;
  childPageId: string;
  image: string;
  imageWidth: number; // fraction of the content width, 0.15 – 1
  imageAspect: number; // width / height
  tableHeader: boolean; // table: first row is a header
  trashedAt: number;
  createdAt: number;
  updatedAt: number;
};

export type Page = {
  spaceId: string;
  parentBlockId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
};

type Space = {
  rootPageId: string;
  order: number;
  color: SpaceColor;
  trashedAt: number;
  createdAt: number;
  /** When this space was made the primary one (optional; see primarySpaceId()). */
  primaryAt?: number;
};

export const TEXT_TYPES: BlockType[] = [
  'text', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'todo', 'task', 'quote', 'code',
];
export const isTextType = (t: BlockType) => TEXT_TYPES.includes(t);
export const MAX_INDENT = 6;

const now = () => Date.now();

// ---------- reads ----------

export function getBlock(id: string): Block | undefined {
  if (!store.hasRow('blocks', id)) return undefined;
  const r = store.getRow('blocks', id) as Partial<Block>;
  return {
    pageId: '', type: 'text', text: '', checked: false, due: '', lang: '', indent: 0, order: 0, childPageId: '',
    image: '', imageWidth: 1, imageAspect: 1.5, tableHeader: false, trashedAt: 0, createdAt: 0, updatedAt: 0,
    ...r,
  } as Block;
}

export function getPage(id: string): Page | undefined {
  if (!store.hasRow('pages', id)) return undefined;
  return store.getRow('pages', id) as unknown as Page;
}

export function liveBlockIds(pageId: string): string[] {
  return indexes.getSliceRowIds(LIVE_BLOCKS, pageId);
}

/** Space id of a page, or undefined. */
export function spaceOf(pageId: string): string | undefined {
  return getPage(pageId)?.spaceId;
}

/** True if the page exists and nothing above it (blocks, pages, space) is trashed. */
export function isPageAlive(pageId: string, depth = 0): boolean {
  const page = getPage(pageId);
  if (!page || depth > 200) return false;
  if (!page.parentBlockId) {
    const space = store.getRow('spaces', page.spaceId) as Partial<Space>;
    return !!space.rootPageId && !space.trashedAt;
  }
  const parent = getBlock(page.parentBlockId);
  // The owner block must point back (a merge can leave a page whose block now owns another page).
  if (!parent || parent.trashedAt || parent.type !== 'page' || parent.childPageId !== pageId) return false;
  return isPageAlive(parent.pageId, depth + 1);
}

/** Root → … → page chain of page ids. */
export function pagePath(pageId: string): string[] {
  const path: string[] = [];
  let cur: string | undefined = pageId;
  while (cur && path.length < 200) {
    path.unshift(cur);
    const page = getPage(cur);
    if (!page?.parentBlockId) break;
    cur = getBlock(page.parentBlockId)?.pageId;
  }
  return path;
}

export function liveSpaceIds(s: SpacesStore = store): string[] {
  return s
    .getSortedRowIds('spaces', 'order')
    .filter((id) => !s.getCell('spaces', id, 'trashedAt'));
}

/** The store, or another device's copy of it (the checks merge two stores). */
type SpacesStore = Pick<typeof store, 'getSortedRowIds' | 'getRowIds' | 'getCell' | 'setCell'>;

const primaryAtOf = (s: SpacesStore, id: string) => {
  const v = s.getCell('spaces', id, 'primaryAt');
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
};

/**
 * The primary space (★ in the space switcher; it opens at start): the live space with the latest `primaryAt`
 * (ties: the larger id), else – no live space was ever starred – the first live space. Exactly one by
 * construction, also after a sync merge of two devices that starred different spaces (the later star wins) and
 * when the primary space is trashed (the one starred before it, or the first, takes over until it's restored).
 */
export function primarySpaceId(s: SpacesStore = store): string | undefined {
  const live = liveSpaceIds(s);
  let best: string | undefined;
  let bestAt = 0;
  for (const id of live) {
    const at = primaryAtOf(s, id);
    if (at > bestAt || (at === bestAt && at > 0 && best !== undefined && id > best)) {
      best = id;
      bestAt = at;
    }
  }
  return best ?? live[0];
}

/** Makes a space the primary one: a `primaryAt` above every other (even when this device's clock is behind). */
export function setPrimarySpace(spaceId: string, s: SpacesStore = store) {
  if (primarySpaceId(s) === spaceId) return;
  const highest = Math.max(0, ...s.getRowIds('spaces').map((id) => primaryAtOf(s, id)));
  s.setCell('spaces', spaceId, 'primaryAt', Math.max(now(), highest + 1));
}

// ---------- spaces ----------

export function createSpace(title = 'New space'): { spaceId: string; rootPageId: string } {
  const spaceId = newId();
  const rootPageId = newId();
  const order = Math.max(0, ...store.getRowIds('spaces').map((id) => Number(store.getCell('spaces', id, 'order') ?? 0))) + 1;
  store.transaction(() => {
    store.setRow('pages', rootPageId, { spaceId, parentBlockId: '', title, createdAt: now(), updatedAt: now() });
    store.setRow('spaces', spaceId, { rootPageId, order, color: nextSpaceColor(), trashedAt: 0, createdAt: now() });
  });
  return { spaceId, rootPageId };
}

/** First palette color no live space uses yet (cycles once all are taken). */
function nextSpaceColor(): SpaceColor {
  const used = store.getRowIds('spaces').map((id) => store.getCell('spaces', id, 'color'));
  return SPACE_COLOR_IDS.find((c) => !used.includes(c)) ?? SPACE_COLOR_IDS[used.length % SPACE_COLOR_IDS.length];
}

export function setSpaceColor(spaceId: string, color: SpaceColor) {
  store.setCell('spaces', spaceId, 'color', color);
}

/** Older data has no space colors – give each space a distinct one. */
export function ensureSpaceColors() {
  store.transaction(() => {
    for (const id of store.getSortedRowIds('spaces', 'order')) {
      if (!store.getCell('spaces', id, 'color')) store.setCell('spaces', id, 'color', nextSpaceColor());
    }
  });
}

export function trashSpace(spaceId: string) {
  store.setCell('spaces', spaceId, 'trashedAt', now());
}

export function restoreSpace(spaceId: string) {
  store.setCell('spaces', spaceId, 'trashedAt', 0);
}

export function deleteSpaceForever(spaceId: string) {
  store.transaction(() => {
    const root = String(store.getCell('spaces', spaceId, 'rootPageId') ?? '');
    if (root) deletePageTree(root);
    store.delRow('spaces', spaceId);
  });
}

// ---------- pages ----------

export function setPageTitle(pageId: string, title: string) {
  store.setPartialRow('pages', pageId, { title, updatedAt: now() });
}

function deletePageTree(pageId: string) {
  for (const id of store.getRowIds('blocks')) {
    if (store.getCell('blocks', id, 'pageId') !== pageId) continue;
    const child = String(store.getCell('blocks', id, 'childPageId') ?? '');
    if (child) deletePageTree(child);
    if (store.getCell('blocks', id, 'type') === 'table') deleteTableData(id);
    store.delRow('blocks', id);
  }
  store.delRow('pages', pageId);
}

// ---------- blocks ----------

const orderOf = (id: string) => toOrder(store.getCell('blocks', id, 'order'));
const byOrder = (a: string, b: string) => compareOrder(orderOf(a), a, orderOf(b), b);

/** Live block ids of a page read straight from the store (indexes lag inside transactions). Ties by id, like the index. */
function orderedIds(pageId: string): string[] {
  return store
    .getRowIds('blocks')
    .filter((id) => store.getCell('blocks', id, 'pageId') === pageId && !store.getCell('blocks', id, 'trashedAt'))
    .sort(byOrder);
}

/**
 * Orders 1, 2, 3, … for all blocks of a page (trashed ones too, so they restore in place), keeping their
 * order. Used when there's no room left between two neighbours – rare, and deterministic across devices.
 */
function renumberPage(pageId: string) {
  store.transaction(() => {
    store
      .getRowIds('blocks')
      .filter((id) => store.getCell('blocks', id, 'pageId') === pageId)
      .sort(byOrder)
      .forEach((id, i) => {
        if (orderOf(id) !== i + 1) store.setCell('blocks', id, 'order', i + 1);
      });
  });
}

function orderBetween(pageId: string, afterId: string | null): number {
  const at = () => {
    const ids = orderedIds(pageId);
    const o = (id: string | undefined) => (id === undefined ? undefined : orderOf(id));
    if (afterId === null) return between(undefined, o(ids[0]));
    const idx = ids.indexOf(afterId);
    if (idx === -1) return between(o(ids[ids.length - 1]), undefined);
    return between(o(ids[idx]), o(ids[idx + 1]));
  };
  const order = at();
  if (order !== undefined) return order;
  renumberPage(pageId);
  return at()!;
}

/**
 * Insert a block. `afterId` = the block to insert after; `null` = top of page;
 * `undefined` = end of page.
 */
export function addBlock(pageId: string, afterId: string | null | undefined, partial: Partial<Block> = {}): string {
  const id = newId();
  const order = afterId === undefined ? orderBetween(pageId, '__end__') : orderBetween(pageId, afterId);
  store.setRow('blocks', id, {
    pageId, type: 'text', text: '', checked: false, indent: 0, childPageId: '', image: '',
    imageWidth: 1, imageAspect: 1.5, trashedAt: 0, createdAt: now(), updatedAt: now(),
    ...partial,
    order,
  } as any);
  return id;
}

export function updateBlock(id: string, partial: Partial<Block>) {
  if (!store.hasRow('blocks', id)) return;
  // A due date belongs to the to-do: turning it into something else drops it (it doesn't come back later).
  const dropDue = partial.type && partial.type !== 'task' && partial.due === undefined && store.getCell('blocks', id, 'due');
  // Likewise a code block's language.
  const dropLang = partial.type && partial.type !== 'code' && partial.lang === undefined && store.getCell('blocks', id, 'lang');
  store.setPartialRow('blocks', id, { ...(partial as any), ...(dropDue ? { due: '' } : {}), ...(dropLang ? { lang: '' } : {}), updatedAt: now() });
}

/** Remove a block that was never meaningful (e.g. merged away while typing). */
export function removeBlock(id: string) {
  const b = getBlock(id);
  if (!b) return;
  store.transaction(() => {
    if (b.childPageId) deletePageTree(b.childPageId);
    if (b.type === 'table') deleteTableData(id);
    store.delRow('blocks', id);
  });
}

/** Creates a sub-page and the block that owns it. Returns both ids. */
export function addSubpage(pageId: string, afterId: string | null | undefined, title = '') {
  const childPageId = newId();
  let blockId = '';
  store.transaction(() => {
    const spaceId = spaceOf(pageId) ?? '';
    blockId = addBlock(pageId, afterId, { type: 'page', childPageId });
    store.setRow('pages', childPageId, { spaceId, parentBlockId: blockId, title, createdAt: now(), updatedAt: now() });
  });
  return { blockId, childPageId };
}

/** Turn an existing block into a sub-page block (used by "/page"). */
export function convertToSubpage(blockId: string, title = '') {
  const b = getBlock(blockId);
  if (!b) return '';
  const childPageId = newId();
  store.transaction(() => {
    store.setRow('pages', childPageId, {
      spaceId: spaceOf(b.pageId) ?? '', parentBlockId: blockId, title,
      createdAt: now(), updatedAt: now(),
    });
    updateBlock(blockId, { type: 'page', childPageId, text: '' });
  });
  return childPageId;
}

// ---------- tables ----------

/** Turn an existing (empty) block into a table – "/table": 3×3 with a header row. */
export function convertToTable(blockId: string, rows: string[][] = [['', '', ''], ['', '', ''], ['', '', '']], header = true) {
  if (!getBlock(blockId)) return;
  store.transaction(() => {
    updateBlock(blockId, { type: 'table', text: '', tableHeader: header });
    fillTable(blockId, rows);
  });
}

/**
 * Insert a table block filled with `rows` (e.g. from `parseMarkdownTable`). `afterId` as in addBlock.
 * Returns the block id.
 */
export function addTableBlock(pageId: string, afterId: string | null | undefined, rows: string[][], header = true): string {
  let id = '';
  store.transaction(() => {
    id = addBlock(pageId, afterId, { type: 'table', tableHeader: header });
    fillTable(id, rows);
  });
  return id;
}

export function setTableHeader(blockId: string, on: boolean) {
  updateBlock(blockId, { tableHeader: on });
}

/** Deleting via the block menu moves the block (and a sub-page with everything in it) to the trash. */
export function trashBlock(id: string) {
  updateBlock(id, { trashedAt: now() });
}

export function restoreBlock(id: string) {
  const b = getBlock(id);
  if (!b) return;
  // Back at its original position – unless a block inserted meanwhile took its order: then right after that one.
  const live = orderedIds(b.pageId).filter((x) => x !== id);
  if (!live.some((x) => orderOf(x) === b.order)) return updateBlock(id, { trashedAt: 0 });
  const prev = live.filter((x) => orderOf(x) <= b.order).pop() ?? null;
  store.transaction(() => updateBlock(id, { trashedAt: 0, order: orderBetween(b.pageId, prev) }));
}

export function deleteBlockForever(id: string) {
  removeBlock(id);
}

export function moveBlock(id: string, dir: -1 | 1) {
  const b = getBlock(id);
  if (!b) return;
  const ids = orderedIds(b.pageId);
  const i = ids.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= ids.length) return;
  store.transaction(() => {
    if (orderOf(id) === orderOf(ids[j])) renumberPage(b.pageId); // equal orders can't be swapped
    const [mine, other] = [orderOf(id), orderOf(ids[j])];
    updateBlock(id, { order: other });
    updateBlock(ids[j], { order: mine });
  });
}

/** A block plus the consecutive blocks indented under it (moved together when dragging). */
export function blockGroup(id: string): string[] {
  const b = getBlock(id);
  if (!b) return [];
  const ids = orderedIds(b.pageId);
  const group = [id];
  for (let i = ids.indexOf(id) + 1; i < ids.length; i++) {
    if ((getBlock(ids[i])?.indent ?? 0) <= b.indent) break;
    group.push(ids[i]);
  }
  return group;
}

/**
 * Move a group of blocks so it sits right before `beforeId` (null = end of page).
 * Indents shift so the group fits under the block it lands after.
 */
export function moveGroup(group: string[], beforeId: string | null) {
  const first = getBlock(group[0]);
  if (!first) return;
  const ids = orderedIds(first.pageId).filter((id) => !group.includes(id));
  const at = beforeId ? ids.indexOf(beforeId) : ids.length;
  if (at < 0) return;
  const bounds = () => {
    const o = (id: string | undefined) => (id ? orderOf(id) : undefined);
    const prevOrder = o(ids[at - 1]);
    const nextOrder = o(ids[at]);
    const lo = prevOrder ?? (nextOrder !== undefined ? nextOrder - group.length - 1 : 0);
    return [lo, nextOrder ?? lo + group.length + 1];
  };
  const prevIndent = ids[at - 1] ? getBlock(ids[at - 1])!.indent : -1;
  const shift = Math.min(first.indent, prevIndent + 1) - first.indent;
  store.transaction(() => {
    let [lo, hi] = bounds();
    if (!((hi - lo) / (group.length + 1) > MIN_GAP)) {
      renumberPage(first.pageId);
      [lo, hi] = bounds();
    }
    group.forEach((id, i) => {
      const b = getBlock(id)!;
      updateBlock(id, {
        order: lo + ((hi - lo) * (i + 1)) / (group.length + 1),
        indent: Math.max(0, Math.min(MAX_INDENT, b.indent + shift)),
      });
    });
  });
}

/** Move a block (and a sub-page with its whole tree) to another page. */
export function moveBlockToPage(id: string, targetPageId: string) {
  const b = getBlock(id);
  if (!b || b.pageId === targetPageId || !isPageAlive(targetPageId)) return;
  // Prevent moving a page into itself or its own descendants.
  if (b.childPageId && pagePath(targetPageId).includes(b.childPageId)) return;
  const targetSpace = spaceOf(targetPageId) ?? '';
  store.transaction(() => {
    updateBlock(id, { pageId: targetPageId, indent: 0, order: orderBetween(targetPageId, '__end__') });
    if (b.childPageId) setSpaceRecursive(b.childPageId, targetSpace);
  });
}

// ---------- organising pages (sidebar tree) ----------

/** Live sub-pages of a page, in the order of their page blocks (the sidebar tree's order). */
export function childPages(pageId: string): string[] {
  return orderedIds(pageId)
    .filter((id) => store.getCell('blocks', id, 'type') === 'page')
    .map((id) => String(store.getCell('blocks', id, 'childPageId') ?? ''))
    .filter(Boolean);
}

/** Where a page goes under its new parent: right before / after a sibling sub-page, or at the end of the page. */
export type PagePlace = { before: string } | { after: string } | 'end';

/**
 * The order and indent `movePage` would give the page's owner block, or null when the move is refused
 * (a space's root page, a trashed page or parent, the page itself or one of its sub-pages as the new parent,
 * a sibling that isn't a live sub-page of the parent) or would change nothing.
 */
function pageMovePlan(
  pageId: string, parentId: string, place: PagePlace,
): { owner: string; indent: number; prev: string | undefined; next: string | undefined } | null {
  const owner = getPage(pageId)?.parentBlockId;
  const b = owner ? getBlock(owner) : undefined;
  if (!owner || !b || b.type !== 'page' || b.childPageId !== pageId) return null;
  if (!isPageAlive(pageId) || !isPageAlive(parentId) || pagePath(parentId).includes(pageId)) return null;
  // The parent's live blocks without the moved one; the page block goes in before ids[at].
  const ids = orderedIds(parentId).filter((id) => id !== owner);
  let at = ids.length;
  let indent = 0;
  if (place !== 'end') {
    const sibling = 'before' in place ? place.before : place.after;
    const sb = getPage(sibling)?.parentBlockId ?? '';
    const i = ids.indexOf(sb);
    if (sibling === pageId || i < 0 || getBlock(sb)?.childPageId !== sibling) return null;
    indent = getBlock(sb)!.indent;
    if ('before' in place) at = i;
    else {
      // After the sibling and the blocks indented under it (they stay with it).
      const group = blockGroup(sb).filter((id) => id !== owner);
      at = ids.indexOf(group[group.length - 1]) + 1;
    }
  }
  // Same spot (same page, same neighbours): nothing to do.
  if (b.pageId === parentId) {
    const all = orderedIds(parentId);
    const i = all.indexOf(owner);
    if ((all[i - 1] ?? null) === (ids[at - 1] ?? null) && (all[i + 1] ?? null) === (ids[at] ?? null)) return null;
  }
  return { owner, indent, prev: ids[at - 1], next: ids[at] };
}

/** Whether `movePage` with these arguments would move the page (false: refused, or already there). */
export function canMovePage(pageId: string, parentId: string, place: PagePlace = 'end'): boolean {
  return !!pageMovePlan(pageId, parentId, place);
}

/**
 * Make a page a sub-page of `parentId` (sidebar tree: drag a page onto another, between rows, or the keys):
 * its owner `page` block moves into the parent page – before / after a sibling's page block, or at the end.
 * The other blocks keep their order; the moved block takes the sibling's indent (0 at the end).
 * A normal block move (one transaction, one undo step) – no new data, nothing to migrate or repair.
 * Returns false and changes nothing when the move is refused or would leave the page where it is.
 */
export function movePage(pageId: string, parentId: string, place: PagePlace = 'end'): boolean {
  let moved = false;
  store.transaction(() => {
    const plan = pageMovePlan(pageId, parentId, place);
    if (!plan) return;
    const o = (id: string | undefined) => (id === undefined ? undefined : orderOf(id));
    let order = between(o(plan.prev), o(plan.next));
    if (order === undefined) {
      // No room left between the neighbours: renumber the page and take the midpoint again.
      renumberPage(parentId);
      order = between(o(plan.prev), o(plan.next))!;
    }
    updateBlock(plan.owner, { pageId: parentId, indent: plan.indent, order });
    const space = spaceOf(parentId) ?? '';
    if (spaceOf(pageId) !== space) setSpaceRecursive(pageId, space);
    moved = true;
  });
  return moved;
}

// ---------- multi-block operations (selection, paste) ----------

/** Selected ids + their indented children, in page order, without duplicates. */
export function expandSelection(ids: string[]): string[] {
  const first = getBlock(ids[0] ?? '');
  if (!first) return [];
  const set = new Set<string>();
  for (const id of ids) for (const g of blockGroup(id)) set.add(g);
  return orderedIds(first.pageId).filter((id) => set.has(id));
}

/** Pages a block (or its sub-page tree) can't be moved into: itself and its descendants. */
function wouldNest(blockIds: string[], targetPageId: string) {
  const path = pagePath(targetPageId);
  return blockIds.some((id) => {
    const child = getBlock(id)?.childPageId;
    return !!child && path.includes(child);
  });
}

/** Move blocks (keeping order and relative indent) to the end of another page. */
export function moveBlocksToPage(ids: string[], targetPageId: string): boolean {
  const group = expandSelection(ids);
  if (!group.length || wouldNest(group, targetPageId) || !isPageAlive(targetPageId)) return false;
  const minIndent = Math.min(...group.map((id) => getBlock(id)!.indent));
  const targetSpace = spaceOf(targetPageId) ?? '';
  store.transaction(() => {
    let order = orderBetween(targetPageId, '__end__');
    for (const id of group) {
      const b = getBlock(id)!;
      updateBlock(id, { pageId: targetPageId, indent: b.indent - minIndent, order: order++ });
      if (b.childPageId) setSpaceRecursive(b.childPageId, targetSpace);
    }
  });
  return true;
}

/** Notion's "Turn into page": a new sub-page where the first block was, containing the blocks. */
export function turnIntoPage(ids: string[], title: string): string | undefined {
  const group = expandSelection(ids);
  const first = getBlock(group[0] ?? '');
  if (!first) return;
  const pageIds = orderedIds(first.pageId);
  const prev = pageIds[pageIds.indexOf(group[0]) - 1] ?? null;
  let childPageId = '';
  store.transaction(() => {
    const created = addSubpage(first.pageId, prev, title.trim());
    childPageId = created.childPageId;
    updateBlock(created.blockId, { indent: first.indent });
    moveBlocksToPage(group, childPageId);
  });
  return childPageId;
}

export function trashBlocks(ids: string[]) {
  store.transaction(() => expandSelection(ids).forEach((id) => trashBlock(id)));
}

/** Every live page with its breadcrumb, for "Move to…". */
export function allPages(): { id: string; path: string[]; spaceId: string }[] {
  return store
    .getRowIds('pages')
    .filter((id) => isPageAlive(id))
    .map((id) => ({
      id,
      spaceId: String(store.getCell('pages', id, 'spaceId') ?? ''),
      path: pagePath(id).map((p) => String(store.getCell('pages', p, 'title') || 'Untitled')),
    }))
    .sort((a, b) => a.path.join('/').localeCompare(b.path.join('/')));
}

// ---------- page links ----------
// `[Title](page:<id>)` in block text or table cells (src/lib/links.ts). A link never owns its target:
// only a `page` block does (childPageId), so links are ignored by trash, move, paste and delete.

/** What a page link points at: a live page, one in the Trash (or under a trashed parent), or nothing. */
export function pageLinkState(pageId: string): { state: 'live' | 'trashed' | 'missing'; title: string } {
  const page = getPage(pageId);
  if (!page) return { state: 'missing', title: '' };
  return { state: isPageAlive(pageId) ? 'live' : 'trashed', title: String(page.title ?? '') };
}

/**
 * A new text block holding just a link to `targetPageId`, right before `beforeId` on `pageId` (null = at the end) –
 * a page dragged from the sidebar into the editor. Any live page may be linked, also in another space or the page
 * itself. One transaction, so one undo step. Returns the new block's id, or '' when nothing was added.
 */
export function insertPageLinkBlock(pageId: string, beforeId: string | null, targetPageId: string): string {
  if (!isPageAlive(pageId) || !isPageAlive(targetPageId)) return '';
  const ids = orderedIds(pageId);
  const at = beforeId === null ? ids.length : ids.indexOf(beforeId);
  if (at < 0) return '';
  const title = String(store.getCell('pages', targetPageId, 'title') || 'Untitled');
  // After the block above the spot (null = top of the page; undefined = the end).
  const after = at === ids.length ? undefined : at === 0 ? null : ids[at - 1];
  let id = '';
  store.transaction(() => (id = addBlock(pageId, after, { text: linkMarkdown(title, pageHref(targetPageId)) })));
  return id;
}

/** Live pages (other than itself) whose live blocks or table cells link to `pageId`, sorted by path. */
export function backlinks(pageId: string): { id: string; path: string[] }[] {
  const sources = new Set<string>();
  const consider = (blockId: string, text: string) => {
    if (!linksToPage(text, pageId)) return;
    const b = getBlock(blockId);
    if (b && !b.trashedAt && b.pageId !== pageId) sources.add(b.pageId);
  };
  for (const id of store.getRowIds('blocks')) consider(id, String(store.getCell('blocks', id, 'text') ?? ''));
  for (const key of store.getRowIds('tableCells')) {
    consider(String(store.getCell('tableCells', key, 'blockId') ?? ''), String(store.getCell('tableCells', key, 'text') ?? ''));
  }
  return [...sources]
    .filter((id) => isPageAlive(id))
    .map((id) => ({ id, path: pagePath(id).map((p) => getPage(p)?.title || 'Untitled') }))
    .sort((a, b) => a.path.join('/').localeCompare(b.path.join('/')));
}

/** Live pages matching a title query (any space), best matches first – for the link picker. */
export function searchPages(query: string, limit = 8): { id: string; title: string; path: string[]; spaceId: string }[] {
  return allPages()
    .map((p) => ({ ...p, title: p.path[p.path.length - 1], score: matchScore(p.path[p.path.length - 1], query) }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.title.localeCompare(b.title))
    .slice(0, limit)
    .map(({ id, title, path, spaceId }) => ({ id, title, path, spaceId }));
}

export type PasteBlock = {
  type: BlockType;
  text: string;
  indent: number;
  checked?: boolean;
  image?: string;
  /** to-do: due date 'YYYY-MM-DD'. */
  due?: string;
  /** code: language ('ts', …); anything else is ignored. */
  lang?: string;
  /** table: rows of cell text and whether the first row is a header. */
  rows?: string[][];
  header?: boolean;
};

/** The language cell of a pasted code block (only a known language; other blocks get none). */
const pastedLang = (b: PasteBlock): { lang?: string } => (b.type === 'code' && codeLang(b.lang) ? { lang: codeLang(b.lang) } : {});

/** Table content of a pasted block (a block of another type gets none). */
function fillPastedTable(id: string, b: PasteBlock) {
  if (b.type === 'table') fillTable(id, b.rows?.length ? b.rows : [['']]);
}

/**
 * Insert pasted blocks into block `id` at the cursor: `before` stays in the block (or the block
 * becomes the first pasted block when it was empty), `after` ends up after the pasted blocks.
 * Returns where the cursor goes: the end of the pasted content.
 */
export function insertPasted(id: string, before: string, after: string, pasted: PasteBlock[]): { id: string; caret: number } {
  const cur = getBlock(id);
  if (!cur || !pasted.length) return { id, caret: before.length };
  const plain = (b: PasteBlock) => b.type === 'text';
  let last = id;
  let caret = 0;
  store.transaction(() => {
    const rest = [...pasted];
    const head = rest[0];
    if (!before.trim() && cur.type === 'text') {
      // Empty text block: it becomes the first pasted block.
      rest.shift();
      updateBlock(id, {
        type: head.type, text: head.text, indent: Math.min(MAX_INDENT, cur.indent + head.indent), checked: !!head.checked,
        ...(head.type === 'task' && isDateKey(head.due) ? { due: head.due } : {}),
        ...pastedLang(head),
        ...(head.image ? { image: head.image, imageWidth: 1, imageAspect: 1.5 } : {}),
        ...(head.type === 'table' ? { tableHeader: !!head.header } : {}),
      });
      fillPastedTable(id, head);
    } else if (head.type !== 'table' && (plain(head) || head.type === cur.type)) {
      // First line continues the current block.
      rest.shift();
      updateBlock(id, { text: before + head.text });
    } else {
      updateBlock(id, { text: before });
    }
    for (const b of rest) {
      last = addBlock(cur.pageId, last, {
        type: b.type, text: b.text, indent: Math.min(MAX_INDENT, cur.indent + b.indent), checked: !!b.checked,
        ...(b.type === 'task' && isDateKey(b.due) ? { due: b.due } : {}),
        ...pastedLang(b),
        ...(b.image ? { image: b.image, imageWidth: 1, imageAspect: 1.5 } : {}),
        ...(b.type === 'table' ? { tableHeader: !!b.header } : {}),
      });
      fillPastedTable(last, b);
    }
    caret = getBlock(last)!.text.length;
    if (after) {
      const lb = getBlock(last)!;
      if (isTextType(lb.type) && lb.type !== 'code') updateBlock(last, { text: lb.text + after });
      else addBlock(cur.pageId, last, { type: 'text', text: after, indent: cur.indent });
    }
  });
  return { id: last, caret };
}

/** A block as copied with Cmd/Ctrl+C (indent relative to the shallowest copied block). */
export type ClipBlock = PasteBlock & {
  imageWidth?: number;
  imageAspect?: number;
  /** Sub-page blocks: a reference, never a second owner of the page. */
  subpage?: { blockId: string; pageId: string; title: string };
};

/** Selected blocks (+ their indented children) as clipboard data. */
export function clipBlocks(ids: string[]): ClipBlock[] {
  const group = expandSelection(ids);
  if (!group.length) return [];
  const min = Math.min(...group.map((id) => getBlock(id)!.indent));
  return group.map((id) => {
    const b = getBlock(id)!;
    const base: ClipBlock = { type: b.type, text: b.text, indent: b.indent - min, checked: b.checked };
    if (b.type === 'task' && b.due) return { ...base, due: b.due };
    if (b.type === 'code' && b.lang) return { ...base, lang: b.lang };
    if (b.type === 'image') return { ...base, image: b.image, imageWidth: b.imageWidth, imageAspect: b.imageAspect };
    if (b.type === 'table') return { ...base, rows: tableText(id), header: b.tableHeader };
    if (b.type === 'page') {
      return { ...base, text: '', subpage: { blockId: id, pageId: b.childPageId, title: getPage(b.childPageId)?.title ?? '' } };
    }
    return base;
  });
}

/**
 * Paste copied blocks after `afterId` (null = top of the page), indented relative to `baseIndent`.
 * A page has exactly one owner block, so sub-pages are never duplicated: one that was cut (its
 * block is still in the Trash) moves here; otherwise it becomes a text line linking to it (`page:`).
 * A cut page pasted into itself or one of its own sub-pages is skipped (`nested`) and stays in the Trash.
 */
export function pasteClipBlocks(
  pageId: string, afterId: string | null, items: ClipBlock[], baseIndent: number,
): { ids: string[]; asTitles: number; nested: number } {
  const ids: string[] = [];
  let asTitles = 0;
  let nested = 0;
  store.transaction(() => {
    let last = afterId;
    const targetSpace = spaceOf(pageId) ?? '';
    for (const it of items) {
      const indent = Math.max(0, Math.min(MAX_INDENT, baseIndent + it.indent));
      if (it.type === 'page' || it.subpage) {
        const cut = it.subpage ? getBlock(it.subpage.blockId) : undefined;
        const isCut = !!cut && !!cut.trashedAt && cut.type === 'page' && cut.childPageId === it.subpage!.pageId;
        if (isCut && wouldNest([it.subpage!.blockId], pageId)) {
          nested++;
          continue;
        }
        if (isCut) {
          const id = it.subpage!.blockId;
          updateBlock(id, { pageId, indent, trashedAt: 0, order: orderBetween(pageId, last) });
          setSpaceRecursive(cut!.childPageId, targetSpace);
          ids.push((last = id));
          continue;
        }
        asTitles++;
        // Not moved: a link to the page (which never owns it), or just its title if it's gone.
        const target = it.subpage?.pageId;
        const text = target && getPage(target)
          ? linkMarkdown(it.subpage?.title || 'Untitled', pageHref(target))
          : `📄 ${it.subpage?.title || 'Untitled'}`;
        last = addBlock(pageId, last, { type: 'text', text, indent });
        ids.push(last);
        continue;
      }
      last = addBlock(pageId, last, {
        type: it.type, text: it.text, indent, checked: !!it.checked,
        ...(it.type === 'image' ? { image: it.image ?? '', imageWidth: it.imageWidth ?? 1, imageAspect: it.imageAspect ?? 1.5 } : {}),
        ...(it.type === 'table' ? { tableHeader: !!it.header } : {}),
        ...(it.type === 'task' && isDateKey(it.due) ? { due: it.due } : {}),
        ...pastedLang(it),
      });
      fillPastedTable(last, it);
      ids.push(last);
    }
  });
  return { ids, asTitles, nested };
}

function setSpaceRecursive(pageId: string, spaceId: string) {
  store.setCell('pages', pageId, 'spaceId', spaceId);
  for (const id of store.getRowIds('blocks')) {
    if (store.getCell('blocks', id, 'pageId') !== pageId) continue;
    const child = String(store.getCell('blocks', id, 'childPageId') ?? '');
    if (child) setSpaceRecursive(child, spaceId);
  }
}

export function emptyTrash() {
  store.transaction(() => {
    for (const id of store.getRowIds('blocks')) if (store.getCell('blocks', id, 'trashedAt')) removeBlock(id);
    for (const id of store.getRowIds('spaces')) if (store.getCell('spaces', id, 'trashedAt')) deleteSpaceForever(id);
  });
}

// ---------- repair after merges (sync, backup import) ----------

/** Page that collects blocks whose page no longer exists (fixed ids: devices repairing at once write the same rows). */
const RECOVERED_PAGE = 'recoveredBlocksPage';
const RECOVERED_BLOCK = 'recoveredBlocksOwner';

/**
 * Read-only check: would repairTree() change anything? One pass over the rows, no writes – cheap enough to
 * run after every burst of remote changes during a live sync session (src/data/sync.ts).
 */
export function treeNeedsRepair(): boolean {
  const str = (t: string, id: string, c: string) => String(store.getCell(t, id, c) ?? '');
  const spaceOf = new Map<string, string>(); // page → its space (roots first, then memoised along the walks)
  for (const s of store.getRowIds('spaces')) {
    const root = str('spaces', s, 'rootPageId');
    if (!root || !store.hasRow('pages', root) || str('pages', root, 'parentBlockId')) return true;
    spaceOf.set(root, s);
  }
  const orders = new Map<string, Set<number>>();
  for (const b of store.getRowIds('blocks')) {
    const page = str('blocks', b, 'pageId');
    if (!store.hasRow('pages', page)) return true;
    const child = str('blocks', b, 'childPageId');
    const type = str('blocks', b, 'type');
    if ((type === 'page') !== !!child) return true;
    if (child && (!store.hasRow('pages', child) || str('pages', child, 'parentBlockId') !== b)) return true;
    if (type === 'table' && (!tableAxis(b, 'tableRows').length || !tableAxis(b, 'tableCols').length)) return true;
    if (store.getCell('blocks', b, 'trashedAt')) continue;
    const set = orders.get(page) ?? orders.set(page, new Set()).get(page)!;
    if (set.has(orderOf(b))) return true;
    set.add(orderOf(b));
  }
  // Every page: an owner block that points back, all the way up to a root (no cycle), and its space's id.
  for (const p of store.getRowIds('pages')) {
    const walk: string[] = [];
    let cur = p;
    while (!spaceOf.has(cur)) {
      if (walk.includes(cur)) return true; // cycle
      walk.push(cur);
      const parent = str('pages', cur, 'parentBlockId');
      if (!parent || str('blocks', parent, 'childPageId') !== cur) return true; // loose or orphaned
      cur = str('blocks', parent, 'pageId');
    }
    const space = spaceOf.get(cur)!;
    for (const w of walk) spaceOf.set(w, space);
    if (str('pages', p, 'spaceId') !== spaceOf.get(p)) return true;
  }
  for (const t of ['tableRows', 'tableCols', 'tableCells']) {
    for (const r of store.getRowIds(t)) if (!store.hasRow('blocks', str(t, r, 'blockId'))) return true;
  }
  return false;
}

/**
 * Restores the tree invariants a merge of two devices' changes can break, without losing content:
 * - a sub-page whose owner block no longer points back (both devices turned the same block into a page) or
 *   is gone gets a new `page` block – right after the old owner, else at the end of its space's root page;
 * - a page block whose page is gone becomes an empty text block; a second block owning the same page is dropped;
 * - blocks whose page is gone move to a "Recovered blocks" page; sub-page cycles (crossed moves) are cut;
 * - spaces without a root page get an empty one; spaceIds follow the tree; equal block orders are renumbered.
 * Idempotent. Rows it creates get ids derived from what they repair, so concurrent repairs converge.
 * Returns the number of fixes.
 */
export function repairTree(): number {
  let fixes = 0;
  const str = (t: string, id: string, c: string) => String(store.getCell(t, id, c) ?? '');
  // Not an edit of the person's: never an undo step.
  withoutUndo(() => {
    // Spaces and their root pages.
    for (const s of store.getRowIds('spaces')) {
      const root = str('spaces', s, 'rootPageId');
      if (!root) {
        store.delRow('spaces', s);
        fixes++;
      } else if (!store.hasRow('pages', root)) {
        store.setRow('pages', root, { spaceId: s, parentBlockId: '', title: '', createdAt: now(), updatedAt: now() });
        fixes++;
      } else if (str('pages', root, 'parentBlockId')) {
        store.setCell('pages', root, 'parentBlockId', '');
        fixes++;
      }
    }
    const rootOf = new Map(store.getRowIds('spaces').map((s) => [str('spaces', s, 'rootPageId'), s]));
    const anyRoot = () => {
      const s = liveSpaceIds()[0] ?? store.getRowIds('spaces')[0];
      if (s) return str('spaces', s, 'rootPageId');
      const created = createSpace('Recovered');
      rootOf.set(created.rootPageId, created.spaceId);
      return created.rootPageId;
    };
    const rootFor = (pageId: string) => {
      const s = str('pages', pageId, 'spaceId');
      const root = str('spaces', s, 'rootPageId');
      return root && store.hasRow('pages', root) ? root : anyRoot();
    };
    /** A new owner block for `pageId` in `inPage`, after `afterId` (undefined = end). */
    const adopt = (pageId: string, inPage: string, afterId?: string) => {
      // Derived id (not random): devices repairing the same merge at once write the same row.
      let id = `${pageId}-owner`;
      for (let i = 2; store.hasRow('blocks', id); i++) id = `${pageId}-owner-${i}`;
      store.setRow('blocks', id, {
        pageId: inPage, type: 'page', text: '', checked: false, indent: 0, childPageId: pageId, image: '',
        imageWidth: 1, imageAspect: 1.5, trashedAt: 0, createdAt: now(), updatedAt: now(),
        order: orderBetween(inPage, afterId && store.getCell('blocks', afterId, 'pageId') === inPage ? afterId : '__end__'),
      });
      store.setCell('pages', pageId, 'parentBlockId', id);
      fixes++;
    };

    // Loose root pages (no parent, no space) become sub-pages of their space's root.
    for (const p of store.getRowIds('pages')) {
      if (!str('pages', p, 'parentBlockId') && !rootOf.has(p)) adopt(p, rootFor(p));
    }

    // Blocks whose page is gone → "Recovered blocks".
    const lost = store.getRowIds('blocks').filter((b) => !store.hasRow('pages', str('blocks', b, 'pageId')));
    if (lost.length) {
      if (!store.hasRow('pages', RECOVERED_PAGE)) {
        store.setRow('pages', RECOVERED_PAGE, { spaceId: '', parentBlockId: '', title: 'Recovered blocks', createdAt: now(), updatedAt: now() });
      }
      if (!str('pages', RECOVERED_PAGE, 'parentBlockId') || !store.hasRow('blocks', str('pages', RECOVERED_PAGE, 'parentBlockId'))) {
        const root = anyRoot();
        const owner = RECOVERED_BLOCK;
        store.setRow('blocks', owner, {
          pageId: root, type: 'page', text: '', checked: false, indent: 0, childPageId: RECOVERED_PAGE, image: '',
          imageWidth: 1, imageAspect: 1.5, trashedAt: 0, createdAt: now(), updatedAt: now(), order: orderBetween(root, '__end__'),
        });
        store.setCell('pages', RECOVERED_PAGE, 'parentBlockId', owner);
      }
      for (const b of lost.sort(byOrder)) {
        store.setPartialRow('blocks', b, { pageId: RECOVERED_PAGE, indent: 0, order: orderBetween(RECOVERED_PAGE, '__end__') });
        fixes++;
      }
    }

    // Sub-pages: exactly one owner block that points back.
    const owners = new Map<string, string[]>();
    for (const b of store.getRowIds('blocks')) {
      const child = str('blocks', b, 'childPageId');
      if (child) owners.set(child, [...(owners.get(child) ?? []), b]);
    }
    for (const p of store.getRowIds('pages')) {
      if (rootOf.has(p)) continue;
      const parent = str('pages', p, 'parentBlockId');
      if (owners.get(p)?.includes(parent)) continue;
      const candidates = (owners.get(p) ?? [])
        .filter((b) => str('blocks', b, 'type') === 'page')
        .sort((a, b) => Number(!!store.getCell('blocks', a, 'trashedAt')) - Number(!!store.getCell('blocks', b, 'trashedAt')) || (a < b ? -1 : 1));
      if (candidates.length) {
        store.setCell('pages', p, 'parentBlockId', candidates[0]);
        fixes++;
      } else if (store.hasRow('blocks', parent)) adopt(p, str('blocks', parent, 'pageId'), parent);
      else adopt(p, rootFor(p));
    }
    for (const b of store.getRowIds('blocks')) {
      const child = str('blocks', b, 'childPageId');
      const isPage = str('blocks', b, 'type') === 'page';
      if (!child) {
        if (isPage) {
          store.setPartialRow('blocks', b, { type: 'text', updatedAt: now() });
          fixes++;
        }
      } else if (!store.hasRow('pages', child)) {
        store.setPartialRow('blocks', b, { type: 'text', childPageId: '', updatedAt: now() });
        fixes++;
      } else if (str('pages', child, 'parentBlockId') !== b) {
        // Another block owns this page: this one is a leftover duplicate (page blocks hold no text).
        if (isPage) store.delRow('blocks', b);
        else store.setPartialRow('blocks', b, { childPageId: '', updatedAt: now() });
        fixes++;
      } else if (!isPage) {
        store.setPartialRow('blocks', b, { type: 'page', updatedAt: now() });
        fixes++;
      }
    }

    // Cycles (two devices moved pages into each other): move the owner block to the space's root.
    for (const p of store.getRowIds('pages')) {
      const seen = new Set<string>();
      let cur = p;
      while (cur && !rootOf.has(cur) && !seen.has(cur)) {
        seen.add(cur);
        cur = str('blocks', str('pages', cur, 'parentBlockId'), 'pageId');
      }
      if (cur && seen.has(cur)) {
        const owner = str('pages', cur, 'parentBlockId');
        const root = rootFor(cur);
        store.setPartialRow('blocks', owner, { pageId: root, indent: 0, order: orderBetween(root, '__end__') });
        fixes++;
      }
    }

    // spaceId follows the tree.
    for (const p of store.getRowIds('pages')) {
      const space = rootOf.get(pagePath(p)[0]);
      if (space && str('pages', p, 'spaceId') !== space) {
        store.setCell('pages', p, 'spaceId', space);
        fixes++;
      }
    }

    // Equal orders among a page's live blocks (two devices inserted at the same spot).
    const seenOrders = new Map<string, Set<number>>();
    const tied = new Set<string>();
    for (const b of store.getRowIds('blocks')) {
      if (store.getCell('blocks', b, 'trashedAt')) continue;
      const p = str('blocks', b, 'pageId');
      const set = seenOrders.get(p) ?? seenOrders.set(p, new Set()).get(p)!;
      if (set.has(orderOf(b))) tied.add(p);
      set.add(orderOf(b));
    }
    for (const p of tied) {
      renumberPage(p);
      fixes++;
    }

    // Table blocks keep at least one row and column; rows/columns/cells of vanished blocks go.
    for (const t of ['tableRows', 'tableCols', 'tableCells']) {
      for (const r of store.getRowIds(t)) {
        if (!store.hasRow('blocks', str(t, r, 'blockId'))) {
          store.delRow(t, r);
          fixes++;
        }
      }
    }
    for (const b of store.getRowIds('blocks')) {
      if (str('blocks', b, 'type') !== 'table') continue;
      for (const axis of ['tableRows', 'tableCols'] as const) {
        if (!tableAxis(b, axis).length) {
          insertTableAxis(b, axis);
          fixes++;
        }
      }
    }
  });
  return fixes;
}

// ---------- first run ----------

/** Seeds a welcome space on a brand-new device. Returns its id, or undefined if data existed. */
export function seedIfEmpty(): string | undefined {
  if (store.getRowCount('spaces') > 0) return undefined;
  let seeded: string | undefined;
  store.transaction(() => {
    const { spaceId, rootPageId } = createSpace('My Space');
    seeded = spaceId;
    let last: string | undefined;
    const add = (type: BlockType, text = '', extra: Partial<Block> = {}) => {
      last = addBlock(rootPageId, last ?? undefined, { type, text, ...extra });
    };
    add('h1', 'Welcome 👋');
    add('text', 'This space is a **root page**. Everything you create lives inside a page – nothing is loose.');
    add('text', 'Type `/` in an empty block to pick a block type, or use shortcuts like `#`, `-`, `1.`, `[]`, `()`, `>` followed by a space.');
    add('task', 'Try a to-do – it also shows up in **To-dos** in the sidebar. Tap its due date to change it', { due: todayKey() });
    add('todo', 'Checkboxes stay on their page');
    add('bullet', 'Press Tab / Shift+Tab (or the toolbar on mobile) to indent');
    add('bullet', 'Like this', { indent: 1 });
    const sub = addSubpage(rootPageId, last, 'Getting started');
    last = sub.blockId;
    addBlock(sub.childPageId, undefined, { type: 'text', text: 'Sub-pages are blocks too. Delete one and it goes to the **Trash**.' });
    add('code', 'const hello = "world";', { lang: 'js' });
  });
  return seeded;
}
