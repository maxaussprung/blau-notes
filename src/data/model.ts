import { todayKey } from '@/lib/dueDate';
import { newId } from '@/lib/id';
import { linkMarkdown, linksToPage, matchScore, pageHref, pageLinkIds } from '@/lib/links';
import { SPACE_COLOR_IDS, SpaceColor } from '@/ui/spaceColors';
import { LIVE_BLOCKS, indexes, store } from './store';
import { deleteTableData, fillTable, tableText } from './tables';

export * from './tables';
export { linkMarkdown, pageHref, pageIdOf, pageLinkIds, wrapLink } from '@/lib/links';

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

export type Space = { rootPageId: string; order: number; color: SpaceColor; trashedAt: number; createdAt: number };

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
    pageId: '', type: 'text', text: '', checked: false, due: '', indent: 0, order: 0, childPageId: '',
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
  if (!parent || parent.trashedAt) return false;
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

export function liveSpaceIds(): string[] {
  return store
    .getSortedRowIds('spaces', 'order')
    .filter((id) => !store.getCell('spaces', id, 'trashedAt'));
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

/** Live block ids of a page read straight from the store (indexes lag inside transactions). */
function orderedIds(pageId: string): string[] {
  return store
    .getRowIds('blocks')
    .filter((id) => store.getCell('blocks', id, 'pageId') === pageId && !store.getCell('blocks', id, 'trashedAt'))
    .sort((a, b) => Number(store.getCell('blocks', a, 'order')) - Number(store.getCell('blocks', b, 'order')));
}

function orderBetween(pageId: string, afterId: string | null): number {
  const ids = orderedIds(pageId);
  const orderOf = (id: string) => Number(store.getCell('blocks', id, 'order') ?? 0);
  if (afterId === null) return ids.length ? orderOf(ids[0]) - 1 : 1;
  const idx = ids.indexOf(afterId);
  if (idx === -1 || idx === ids.length - 1) return (ids.length ? orderOf(ids[ids.length - 1]) : 0) + 1;
  return (orderOf(ids[idx]) + orderOf(ids[idx + 1])) / 2;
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
  store.setPartialRow('blocks', id, { ...(partial as any), updatedAt: now() });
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
  // Put it back at its original position if possible – order is preserved.
  updateBlock(id, { trashedAt: 0 });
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
  const other = getBlock(ids[j])!;
  store.transaction(() => {
    updateBlock(id, { order: other.order });
    updateBlock(ids[j], { order: b.order });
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
  const orderOf = (id: string | undefined) => (id ? getBlock(id)!.order : undefined);
  const prevOrder = orderOf(ids[at - 1]);
  const nextOrder = orderOf(ids[at]);
  const lo = prevOrder ?? (nextOrder !== undefined ? nextOrder - group.length - 1 : 0);
  const hi = nextOrder ?? lo + group.length + 1;
  const prevIndent = ids[at - 1] ? getBlock(ids[at - 1])!.indent : -1;
  const shift = Math.min(first.indent, prevIndent + 1) - first.indent;
  store.transaction(() => {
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
  if (!b || b.pageId === targetPageId) return;
  // Prevent moving a page into itself or its own descendants.
  if (b.childPageId && pagePath(targetPageId).includes(b.childPageId)) return;
  const targetSpace = spaceOf(targetPageId) ?? '';
  store.transaction(() => {
    updateBlock(id, { pageId: targetPageId, indent: 0, order: orderBetween(targetPageId, '__end__') });
    if (b.childPageId) setSpaceRecursive(b.childPageId, targetSpace);
  });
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
  if (!group.length || wouldNest(group, targetPageId)) return false;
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

/** Pages linked from a page's live blocks and table cells. */
export function pageLinksOf(pageId: string): string[] {
  const out = new Set<string>();
  for (const id of liveBlockIds(pageId)) {
    for (const p of pageLinkIds(String(store.getCell('blocks', id, 'text') ?? ''))) out.add(p);
  }
  for (const key of store.getRowIds('tableCells')) {
    const blockId = String(store.getCell('tableCells', key, 'blockId') ?? '');
    const b = getBlock(blockId);
    if (!b || b.pageId !== pageId || b.trashedAt) continue;
    for (const p of pageLinkIds(String(store.getCell('tableCells', key, 'text') ?? ''))) out.add(p);
  }
  return [...out];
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
export function searchPages(query: string, limit = 8): { id: string; title: string; path: string[] }[] {
  return allPages()
    .map((p) => ({ ...p, title: p.path[p.path.length - 1], score: matchScore(p.path[p.path.length - 1], query) }))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.title.localeCompare(b.title))
    .slice(0, limit)
    .map(({ id, title, path }) => ({ id, title, path }));
}

export type PasteBlock = {
  type: BlockType;
  text: string;
  indent: number;
  checked?: boolean;
  image?: string;
  /** to-do: due date 'YYYY-MM-DD'. */
  due?: string;
  /** table: rows of cell text and whether the first row is a header. */
  rows?: string[][];
  header?: boolean;
};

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
        type: head.type, text: head.text, indent: cur.indent + head.indent, checked: !!head.checked,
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
 */
export function pasteClipBlocks(
  pageId: string, afterId: string | null, items: ClipBlock[], baseIndent: number,
): { ids: string[]; asTitles: number } {
  const ids: string[] = [];
  let asTitles = 0;
  store.transaction(() => {
    let last = afterId;
    const targetSpace = spaceOf(pageId) ?? '';
    for (const it of items) {
      const indent = Math.max(0, Math.min(MAX_INDENT, baseIndent + it.indent));
      if (it.type === 'page' || it.subpage) {
        const cut = it.subpage ? getBlock(it.subpage.blockId) : undefined;
        if (cut && cut.trashedAt && cut.type === 'page' && cut.childPageId === it.subpage!.pageId && !wouldNest([it.subpage!.blockId], pageId)) {
          const id = it.subpage!.blockId;
          updateBlock(id, { pageId, indent, trashedAt: 0, order: orderBetween(pageId, last) });
          setSpaceRecursive(cut.childPageId, targetSpace);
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
        ...(it.type === 'task' && it.due ? { due: it.due } : {}),
      });
      fillPastedTable(last, it);
      ids.push(last);
    }
  });
  return { ids, asTitles };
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
    add('code', 'const hello = "world";');
  });
  return seeded;
}
