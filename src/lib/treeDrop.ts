/**
 * Where a page dragged in the sidebar tree lands (src/ui/pageTreeDrag.tsx). Pure, so `npm run test:model` checks it.
 *
 * - Over the middle of a row: **onto** it – the page becomes its last sub-page. The root row is always "onto".
 * - Over the top or bottom quarter of a row: **between** two rows – a sibling at that spot. Under an unfolded
 *   page with sub-pages that is "first sub-page"; at the end of a group of sub-pages, where several levels end
 *   at once, the pointer's indent picks the level (further left = further out), like most tree views.
 */

/** A visible row, top to bottom, in tree order (`top` / `height` in any one coordinate space). */
export type TreeRow = { id: string; depth: number; top: number; height: number; open: boolean; hasChildren: boolean };

export type TreeDrop =
  | { kind: 'onto'; pageId: string }
  /** A sibling under `parentId`: right before `before`, or right after `after`; the line at `lineY` / `depth`. */
  | { kind: 'between'; parentId: string; before?: string; after?: string; depth: number; lineY: number };

/** Share of a row's height at its top and bottom that counts as "between" (the middle is "onto"). */
export const EDGE_SHARE = 0.25;

/** The parent row of `rows[i]`: the closest row above with a smaller depth. */
function parentIndex(rows: TreeRow[], i: number): number {
  for (let j = i - 1; j >= 0; j--) if (rows[j].depth < rows[i].depth) return j;
  return -1;
}

/**
 * The drop for a pointer at `y` (same space as the rows) whose horizontal position corresponds to tree depth
 * `xDepth` (fractional; only used where several levels end at once). Null outside the rows.
 */
export function treeDropAt(rows: TreeRow[], y: number, xDepth: number): TreeDrop | null {
  if (!rows.length) return null;
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (y < first.top) return null;
  // Below the last row (the rest of the list): after it, as if over its bottom edge.
  let i = rows.findIndex((r) => y < r.top + r.height);
  let zone: 'top' | 'mid' | 'bottom';
  if (i < 0) {
    if (y > last.top + last.height + last.height) return null;
    i = rows.length - 1;
    zone = 'bottom';
  } else {
    const r = rows[i];
    const f = (y - r.top) / r.height;
    zone = f < EDGE_SHARE ? 'top' : f > 1 - EDGE_SHARE ? 'bottom' : 'mid';
  }
  const row = rows[i];
  if (zone === 'mid' || row.depth === 0) return { kind: 'onto', pageId: row.id };
  // The gap between rows[a] (above) and rows[a + 1] (below, may not exist).
  const a = zone === 'top' ? i - 1 : i;
  const above = rows[a];
  const below = rows[a + 1] as TreeRow | undefined;
  if (!above) return null;
  const lineY = below ? below.top : above.top + above.height;
  // Right under an unfolded page (the root included): its first sub-page.
  if (below && below.depth > above.depth) {
    return { kind: 'between', parentId: above.id, before: below.id, depth: below.depth, lineY };
  }
  if (above.depth === 0) return null; // only the root, folded: dropping onto it covers this
  // Levels that end here: from the row below's depth (at least 1) up to the row above's.
  const min = Math.max(1, below?.depth ?? 1);
  const depth = Math.max(min, Math.min(above.depth, Math.round(xDepth)));
  // The row at that depth the page goes after: `above` itself or one of its ancestors.
  let p = a;
  while (rows[p].depth > depth) p = parentIndex(rows, p);
  const parent = parentIndex(rows, p);
  if (parent < 0) return null;
  // Before the next sibling when there is one (it is the row below), else after the last one.
  if (below && below.depth === depth) return { kind: 'between', parentId: rows[parent].id, before: below.id, depth, lineY };
  return { kind: 'between', parentId: rows[parent].id, after: rows[p].id, depth, lineY };
}

