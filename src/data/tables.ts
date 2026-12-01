/**
 * Table blocks: rows, columns and cells. Re-exported from model.ts (use it from there).
 *
 * A table is a block of type 'table'; its content lives in three tables keyed by the block id
 * (see store.ts). Rows and columns carry a fractional `order`, cells are keyed by "<rowId>_<colId>",
 * so concurrent edits on different devices merge per cell instead of overwriting one big value.
 * Removing a row/column is an edit inside the block (like deleting text), not a Trash item;
 * the whole table goes to the Trash with its block.
 */
import { newId } from '@/lib/id';
import { tableToMarkdown } from '@/lib/markdownTable';
import { store } from './store';

export type Axis = 'tableRows' | 'tableCols';
export const TABLE_STORE_TABLES = ['tableRows', 'tableCols', 'tableCells'] as const;

export const cellKey = (rowId: string, colId: string) => `${rowId}_${colId}`;

const now = () => Date.now();
/** A little jitter so two devices inserting at the same spot don't produce equal orders. */
const jitter = () => Math.random() * 1e-6;

/** Row or column ids of a table, ordered (read straight from the store: indexes lag in transactions). */
export function tableAxis(blockId: string, axis: Axis): string[] {
  const orderOf = (id: string) => Number(store.getCell(axis, id, 'order') ?? 0);
  return store
    .getRowIds(axis)
    .filter((id) => store.getCell(axis, id, 'blockId') === blockId)
    .sort((a, b) => orderOf(a) - orderOf(b) || (a < b ? -1 : 1));
}

export function getCellText(rowId: string, colId: string): string {
  return String(store.getCell('tableCells', cellKey(rowId, colId), 'text') ?? '');
}

export function setCellText(blockId: string, rowId: string, colId: string, text: string) {
  store.setRow('tableCells', cellKey(rowId, colId), { blockId, rowId, colId, text, updatedAt: now() });
}

/**
 * Insert a row/column. `afterId` = insert after it; `null` = first; `undefined` = last.
 * Returns the new id.
 */
export function insertTableAxis(blockId: string, axis: Axis, afterId?: string | null): string {
  const ids = tableAxis(blockId, axis);
  const orderOf = (id: string) => Number(store.getCell(axis, id, 'order') ?? 0);
  let order: number;
  if (!ids.length) order = 1;
  else if (afterId === null) order = orderOf(ids[0]) - 1;
  else {
    const i = afterId === undefined ? ids.length - 1 : ids.indexOf(afterId);
    if (i < 0 || i === ids.length - 1) order = orderOf(ids[ids.length - 1]) + 1;
    else order = (orderOf(ids[i]) + orderOf(ids[i + 1])) / 2;
  }
  const id = newId();
  store.setRow(axis, id, { blockId, order: order + jitter(), createdAt: now() });
  return id;
}

/** Remove a row/column and its cells. The last row/column stays (a table always has one). */
export function deleteTableAxis(blockId: string, axis: Axis, id: string): boolean {
  if (tableAxis(blockId, axis).length <= 1) return false;
  const field = axis === 'tableRows' ? 'rowId' : 'colId';
  store.transaction(() => {
    for (const c of store.getRowIds('tableCells')) {
      if (store.getCell('tableCells', c, field) === id) store.delRow('tableCells', c);
    }
    store.delRow(axis, id);
  });
  return true;
}

/** Fill a table block's rows/columns (the block row itself is managed by model.ts). */
export function fillTable(blockId: string, rows: string[][]) {
  const nRows = Math.max(1, rows.length);
  const nCols = Math.max(1, ...rows.map((r) => r.length));
  store.transaction(() => {
    const rowIds = Array.from({ length: nRows }, () => insertTableAxis(blockId, 'tableRows'));
    const colIds = Array.from({ length: nCols }, () => insertTableAxis(blockId, 'tableCols'));
    rows.forEach((r, i) =>
      r.forEach((text, j) => {
        if (text) setCellText(blockId, rowIds[i], colIds[j], text);
      }),
    );
  });
}

/** Cell text as rows of strings (cells whose row/column no longer exist are ignored). */
export function tableText(blockId: string): string[][] {
  const cols = tableAxis(blockId, 'tableCols');
  return tableAxis(blockId, 'tableRows').map((r) => cols.map((c) => getCellText(r, c)));
}

export function tableMarkdown(blockId: string): string {
  return tableToMarkdown(tableText(blockId), !!store.getCell('blocks', blockId, 'tableHeader'));
}

/** "Delete forever": rows, columns and cells of a table block (also orphans left by sync). */
export function deleteTableData(blockId: string) {
  store.transaction(() => {
    for (const t of TABLE_STORE_TABLES) {
      for (const id of store.getRowIds(t)) if (store.getCell(t, id, 'blockId') === blockId) store.delRow(t, id);
    }
  });
}
