/**
 * The single source of truth for all user data.
 *
 * We use a TinyBase MergeableStore (a CRDT) so that the app is offline-first today
 * and can be synchronised across devices later by plugging in a Synchronizer
 * (e.g. createWsSynchronizer) without changing the data model.
 *
 * Tables
 *  spaces   – { rootPageId, order, trashedAt, createdAt }
 *             A space's name IS its root page's title.
 *  pages    – { spaceId, parentBlockId, title, createdAt, updatedAt }
 *             parentBlockId is '' for a space's root page; every other page is
 *             owned by exactly one block of type 'page'. Nothing exists loose.
 *  blocks   – { pageId, type, text, checked, due, indent, order, childPageId,
 *               image, imageWidth, imageAspect, tableHeader, trashedAt, createdAt, updatedAt }
 *  tableRows  – { blockId, order, createdAt }   rows of a 'table' block
 *  tableCols  – { blockId, order, createdAt }   columns of a 'table' block
 *  tableCells – { blockId, rowId, colId, text, updatedAt }, keyed "<rowId>_<colId>", so two devices
 *               editing different cells (or adding rows) merge cleanly. A table's data follows
 *               its block: trashed/restored with it, deleted with it (src/data/tables.ts).
 *  feedback – legacy: { title, body, kind, status, context, createdAt, updatedAt } from versions that kept
 *             feedback in the app. No longer written; leftovers are listed on the Feedback screen
 *             (src/data/legacyFeedback.ts) until sent to GitHub or removed.
 */
import { createIndexes, createMergeableStore } from 'tinybase';

export const store = createMergeableStore();
export const indexes = createIndexes(store);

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

indexes.setIndexDefinition(
  LIVE_BLOCKS,
  'blocks',
  (getCell) => (getCell('trashedAt') ? NONE : String(getCell('pageId'))),
  'order',
);
indexes.setIndexDefinition(
  PAGE_LINKS,
  'blocks',
  (getCell) =>
    getCell('type') === 'page' && !getCell('trashedAt') ? String(getCell('pageId')) : NONE,
  'order',
);
indexes.setIndexDefinition(
  TASKS,
  'blocks',
  (getCell) => (getCell('type') === 'task' && !getCell('trashedAt') ? 'all' : NONE),
  'order',
);
indexes.setIndexDefinition(TABLE_ROWS, 'tableRows', 'blockId', 'order');
indexes.setIndexDefinition(TABLE_COLS, 'tableCols', 'blockId', 'order');
