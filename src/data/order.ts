/**
 * Fractional `order` numbers for blocks and table rows/columns. Pure functions, no app imports.
 *
 * Inserting between two neighbours takes the midpoint. When the gap gets too small for that (after ~30 inserts
 * at the same spot), the caller renumbers the list 1, 2, 3, … in its current order and inserts again – rare,
 * deterministic, and two devices renumbering the same list write the same values.
 * Equal orders (two devices inserting at the same spot) are broken by row id, the same way everywhere.
 */

/** Smallest gap that is still split; below it the list gets renumbered. */
export const MIN_GAP = 1e-9;

/** A stored order as a finite number (missing / damaged → 0). */
export const toOrder = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Order between `lo` and `hi` (undefined = no neighbour on that side), or undefined when there is no room. */
export function orderBetween(lo: number | undefined, hi: number | undefined): number | undefined {
  if (lo === undefined) return hi === undefined ? 1 : hi - 1;
  if (hi === undefined) return lo + 1;
  const mid = (lo + hi) / 2;
  return hi - lo > MIN_GAP && mid > lo && mid < hi ? mid : undefined;
}

/** Sort by order, ties by id. */
export function compareOrder(orderA: number, idA: string, orderB: number, idB: string): number {
  return orderA - orderB || (idA < idB ? -1 : idA > idB ? 1 : 0);
}

/** Sort key for TinyBase indexes (`rowIdSorter` only sees keys): order + id, compared by `compareOrderKeys`. */
export const orderKey = (order: unknown, id: string) => `${toOrder(order)} ${id}`;

export function compareOrderKeys(a: unknown, b: unknown): number {
  const sa = String(a);
  const sb = String(b);
  const i = sa.indexOf(' ');
  const j = sb.indexOf(' ');
  return compareOrder(Number(sa.slice(0, i)), sa.slice(i + 1), Number(sb.slice(0, j)), sb.slice(j + 1));
}
