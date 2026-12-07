/**
 * The single source of truth for all user data.
 *
 * We use a TinyBase MergeableStore (a CRDT) so that the app is offline-first today
 * and can be synchronised across devices later by plugging in a Synchronizer
 * (e.g. createWsSynchronizer) without changing the data model.
 *
 * Tables
 *  spaces   – { rootPageId, order, color, trashedAt, createdAt, primaryAt? }
 *             A space's name IS its root page's title. The primary space (★, opens at start) is the live
 *             one with the latest primaryAt, else the first (primarySpaceId() in model.ts).
 *  pages    – { spaceId, parentBlockId, title, createdAt, updatedAt }
 *             parentBlockId is '' for a space's root page; every other page is
 *             owned by exactly one block of type 'page'. Nothing exists loose.
 *  blocks   – { pageId, type, text, checked, due, lang, indent, order, childPageId,
 *               image, imageWidth, imageAspect, tableHeader, trashedAt, createdAt, updatedAt }
 *  tableRows  – { blockId, order, createdAt }   rows of a 'table' block
 *  tableCols  – { blockId, order, createdAt }   columns of a 'table' block
 *  tableCells – { blockId, rowId, colId, text, updatedAt }, keyed "<rowId>_<colId>", so two devices
 *               editing different cells (or adding rows) merge cleanly. A table's data follows
 *               its block: trashed/restored with it, deleted with it (src/data/tables.ts).
 *  feedback – legacy: { title, body, kind, status, context, createdAt, updatedAt } from versions that kept
 *             feedback in the app. No longer written; leftovers are listed in the Feedback dialog
 *             (src/data/legacyFeedback.ts) until sent to GitHub or removed.
 */
import { createIndexes, createMergeableStore, getHlcFunctions, getUniqueId } from 'tinybase';
import { compareOrderKeys, orderKey } from './order';

/**
 * This session's id in the store's clocks (new every launch, as before). Every cell written here is stamped with it;
 * cells merged in from storage or sync keep the stamp of the session that wrote them (undo relies on that).
 */
export const STORE_UNIQUE_ID = getUniqueId();
export const store = createMergeableStore(STORE_UNIQUE_ID);
export const indexes = createIndexes(store);

const [, , , decodeHlc, , , getClientId] = getHlcFunctions(STORE_UNIQUE_ID);
const OWN_CLIENT = getClientId();

/**
 * Inside a did-finish-transaction listener: the "table\0row\0cell" keys whose stamp in this transaction was made
 * here (written by this session), as opposed to changes merged in from storage, another tab or sync.
 */
export function localCells(): Set<string> {
  const out = new Set<string>();
  const [[tables]] = store.getTransactionMergeableChanges();
  for (const [t, [rows]] of Object.entries(tables ?? {})) {
    for (const [r, [cells]] of Object.entries(rows ?? {})) {
      for (const [c, [, hlc]] of Object.entries(cells ?? {})) {
        if (hlc && decodeHlc(hlc)[2] === OWN_CLIENT) out.add(`${t}\u0000${r}\u0000${c}`);
      }
    }
  }
  return out;
}

let housekeeping = 0;
/** Inside a did-finish-transaction listener: the transaction is a withoutUndo() one (repair), not an edit. */
export const isHousekeeping = () => housekeeping > 0;

/**
 * Housekeeping writes (tree repair after sync/import) aren't the person's edits, so undo must skip them.
 * Marks the transaction that is running – or the next one to finish – as not undoable; undo.ts clears it.
 */
export const undoSkip = { next: false };
export function withoutUndo<T>(fn: () => T): T {
  undoSkip.next = true;
  let out!: T;
  housekeeping++;
  try {
    store.transaction(() => {
      out = fn();
    });
  } finally {
    housekeeping--;
  }
  return out;
}

/** Live (non-trashed) blocks of each page, ordered. */
export const LIVE_BLOCKS = 'liveBlocksByPage';
/** Live sub-page blocks of each page, ordered – drives the sidebar tree. */
export const PAGE_LINKS = 'pageLinksByPage';
/** All live to-dos (block type 'task'). */
export const TASKS = 'tasks';
/** Rows / columns of each table block, ordered. */
export const TABLE_ROWS = 'tableRowsByBlock';
export const TABLE_COLS = 'tableColsByBlock';

const NONE = '~';
// Ordered by `order`, ties by row id – the same order model.ts / tables.ts compute from the store.
const byOrder = (getCell: (cellId: string) => unknown, rowId: string) => orderKey(getCell('order'), rowId);

indexes.setIndexDefinition(
  LIVE_BLOCKS,
  'blocks',
  (getCell) => (getCell('trashedAt') ? NONE : String(getCell('pageId'))),
  byOrder,
  undefined,
  compareOrderKeys,
);
indexes.setIndexDefinition(
  PAGE_LINKS,
  'blocks',
  (getCell) =>
    getCell('type') === 'page' && !getCell('trashedAt') ? String(getCell('pageId')) : NONE,
  byOrder,
  undefined,
  compareOrderKeys,
);
indexes.setIndexDefinition(
  TASKS,
  'blocks',
  (getCell) => (getCell('type') === 'task' && !getCell('trashedAt') ? 'all' : NONE),
  byOrder,
  undefined,
  compareOrderKeys,
);
indexes.setIndexDefinition(TABLE_ROWS, 'tableRows', 'blockId', byOrder, undefined, compareOrderKeys);
indexes.setIndexDefinition(TABLE_COLS, 'tableCols', 'blockId', byOrder, undefined, compareOrderKeys);
