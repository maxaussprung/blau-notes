/**
 * Backups: a zip file (src/lib/backupZip.ts) holding one self-contained JSON document with all notes (spaces, pages,
 * blocks, table cells) and the image files kept outside the notes, embedded as base64: web/desktop `img:` files
 * (src/data/imageRefs.ts, keyed by reference, original bytes) and iOS/Android `doc:images/…` files (keyed
 * "images/<name>"). Older web images are data URLs inside the blocks. Older plain .json backups still import.
 *
 * Import can MERGE (add missing rows, keep whichever version of a row is newer) or REPLACE
 * everything (after automatically backing up the current data first).
 */
import * as io from '@/lib/backupIO';
import { readBackupFile, zipBackup } from '@/lib/backupZip';
import { isDateKey } from '@/lib/dueDate';
import { deviceStore, localStore } from './local';
import { BlockType, MAX_INDENT, repairTree } from './model';
import { currentNotebookId, currentNotebookName, fileLabel, listNotebooks, notebookStorage, storageNames } from './notebooks';
import { store } from './store';

const BACKUP_FORMAT = 1;
// `feedback` is legacy (feedback now goes to GitHub Issues): kept so leftover rows survive
// backups and older backups that contain it still restore. `tableRows/Cols/Cells` hold table blocks'
// content (older versions ignore them on import).
const TABLES = ['spaces', 'pages', 'blocks', 'tableRows', 'tableCols', 'tableCells', 'feedback'] as const;

type Rows = Record<string, Record<string, string | number | boolean>>;

// Backups are marked `app: 'notit'`. Backups made before the app was called Notit say `app: 'simple-notes'` (and
// some test builds `blau-notes`): imports keep accepting them – that is how notes from those versions come back.
const BACKUP_MAGIC = 'notit';
const ACCEPTED_MAGIC: readonly string[] = [BACKUP_MAGIC, 'simple-notes', 'blau-notes'];

export type Backup = {
  app: typeof BACKUP_MAGIC;
  format: number;
  createdAt: string;
  tables: Partial<Record<(typeof TABLES)[number], Rows>>;
  /** Image files as base64: web/desktop "img:<sha256>.<ext>" files, iOS/Android "images/<name>" files. */
  images?: Record<string, string>;
};

export type BackupSummary = {
  createdAt: string;
  spaces: string[];
  pages: number;
  blocks: number;
  /** Legacy feedback rows (see src/data/legacyFeedback.ts). */
  feedback: number;
  images: number;
  /** Damaged or dangling rows left out on import (e.g. a block whose page isn't in the file). */
  skipped: number;
};

const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/**
 * `notit-<notebook>-<kind>-<date>-<time>.zip`, e.g. `notit-My-notes-auto-2026-12-07-081500.zip`.
 * `before-<version>`: the copy made before a new app version's first start (see startPreUpdateBackup);
 * `before-delete`: the copy made before a notebook is deleted (src/data/notebookActions.ts).
 */
export function backupFileName(kind: 'auto' | 'manual' | 'before-import' | 'before-delete' | `before-${string}`, d = new Date(), notebook = currentNotebookName()) {
  return `notit-${fileLabel(notebook)}-${kind}-${dayKey(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.zip`;
}

/** A copy of the notes as they are right now (synchronous: nothing can change them in between). */
function snapshotTables(): Backup['tables'] {
  return pickTables(store.getTables() as Record<string, Rows>);
}

/** The backed-up tables out of a notebook's tables. */
export function pickTables(all: Record<string, Rows>): Backup['tables'] {
  const tables: Backup['tables'] = {};
  for (const t of TABLES) tables[t] = all[t] ?? {};
  return tables;
}

export async function createBackup(tables = snapshotTables()): Promise<Backup> {
  const images = await io.collectImages(tables.blocks ?? {});
  return {
    app: BACKUP_MAGIC,
    format: BACKUP_FORMAT,
    createdAt: new Date().toISOString(),
    tables,
    ...(Object.keys(images).length ? { images } : {}),
  };
}

function summarize(b: Backup, skipped = 0): BackupSummary {
  const pages = b.tables.pages ?? {};
  const spaces = Object.values(b.tables.spaces ?? {})
    .filter((s) => !s.trashedAt)
    .map((s) => String(pages[String(s.rootPageId)]?.title || 'Untitled'));
  return {
    createdAt: b.createdAt,
    spaces,
    pages: Object.keys(pages).length,
    blocks: Object.keys(b.tables.blocks ?? {}).length,
    feedback: Object.keys(b.tables.feedback ?? {}).length,
    images: Object.keys(b.images ?? {}).length,
    skipped,
  };
}

const BLOCK_TYPES: BlockType[] = [
  'text', 'h1', 'h2', 'h3', 'bullet', 'numbered', 'todo', 'task', 'quote', 'code', 'divider', 'image', 'table', 'page',
];
type Row = Rows[string];
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Checks cell types and references, repairing what can be repaired (a page block without its page becomes text,
 * a bad order/indent/due/lang/type gets a safe value) and leaving out rows that would dangle (a block whose page isn't
 * in the file, a space without its root page, table rows of a missing table, …). Returns the number left out.
 */
function sanitize(tables: Backup['tables']): number {
  let skipped = 0;
  const keep = (t: keyof Backup['tables'], ok: (row: Row, id: string) => boolean) => {
    const rows = tables[t];
    if (!rows) return;
    for (const [id, row] of Object.entries(rows)) {
      if (!ok(row, id)) {
        delete rows[id];
        skipped++;
      }
    }
  };
  const has = (t: keyof Backup['tables'], id: unknown) => isStr(id) && !!tables[t] && Object.prototype.hasOwnProperty.call(tables[t], id);
  // Repair cell types first.
  keep('pages', (r) => {
    if (!isStr(r.spaceId)) return false;
    if (!isStr(r.parentBlockId)) r.parentBlockId = '';
    if (!isStr(r.title)) r.title = '';
    return true;
  });
  keep('spaces', (r) => {
    if (!has('pages', r.rootPageId)) return false;
    if (!isNum(r.order)) r.order = 0;
    if (!isNum(r.trashedAt)) r.trashedAt = 0;
    if (r.primaryAt !== undefined && !isNum(r.primaryAt)) delete r.primaryAt; // older backups have none: fine
    return true;
  });
  keep('blocks', (r) => {
    if (!has('pages', r.pageId)) return false;
    if (!BLOCK_TYPES.includes(r.type as BlockType)) r.type = 'text';
    if (!isStr(r.text)) r.text = '';
    if (!isNum(r.order)) r.order = 0;
    r.indent = isNum(r.indent) ? Math.max(0, Math.min(MAX_INDENT, Math.round(r.indent))) : 0;
    if (r.due !== undefined && !isDateKey(r.due)) r.due = '';
    if (r.lang !== undefined && !isStr(r.lang)) r.lang = ''; // an unknown language name is kept, shown as plain text
    if (r.childPageId !== undefined && !isStr(r.childPageId)) r.childPageId = '';
    if (r.type === 'page' && !has('pages', r.childPageId)) Object.assign(r, { type: 'text', childPageId: '' });
    return true;
  });
  for (const axis of ['tableRows', 'tableCols'] as const) {
    keep(axis, (r) => {
      if (!has('blocks', r.blockId)) return false;
      if (!isNum(r.order)) r.order = 0;
      return true;
    });
  }
  keep('tableCells', (r) => has('tableRows', r.rowId) && has('tableCols', r.colId) && isStr(r.blockId) && (isStr(r.text) || r.text === undefined));
  return skipped;
}

/** Parse and validate a backup file's text. */
export function parseBackup(text: string): { ok: true; backup: Backup; summary: BackupSummary } | { ok: false; error: string } {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file is not valid JSON.' };
  }
  const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!isObject(data) || !ACCEPTED_MAGIC.includes(data.app as string)) {
    return { ok: false, error: 'This is not a Notit backup.' };
  }
  if (!isObject(data.tables)) return { ok: false, error: 'This backup is damaged: it has no notes data.' };
  if (typeof data.format !== 'number' || !Number.isInteger(data.format) || data.format < 1) {
    return { ok: false, error: 'This backup is damaged: unknown format.' };
  }
  if (data.format > BACKUP_FORMAT) {
    return { ok: false, error: 'This backup was made by a newer version of the app. Please update first.' };
  }
  const tables: Backup['tables'] = {};
  let skipped = 0;
  for (const t of TABLES) {
    const rows = data.tables[t];
    if (rows === undefined) continue;
    if (!isObject(rows)) return { ok: false, error: `The backup's "${t}" data is damaged.` };
    const clean: Rows = {};
    for (const [id, row] of Object.entries(rows)) {
      const cellsOk = isObject(row) && Object.values(row).every((v) => ['string', 'number', 'boolean'].includes(typeof v));
      if (cellsOk) clean[id] = { ...(row as Row) };
      else skipped++;
    }
    tables[t] = clean;
  }
  skipped += sanitize(tables);
  // Nothing to restore (e.g. `tables: {}`): refuse, so a "replace" can't wipe the notes for an empty file.
  if (!Object.keys(tables.spaces ?? {}).length) return { ok: false, error: 'This backup contains no spaces – nothing to import.' };
  const images = isObject(data.images) ? (Object.fromEntries(Object.entries(data.images).filter(([, v]) => typeof v === 'string')) as Record<string, string>) : undefined;
  const backup: Backup = {
    app: BACKUP_MAGIC,
    format: data.format,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
    tables,
    ...(images ? { images } : {}),
  };
  return { ok: true, backup, summary: summarize(backup, skipped) };
}

const versionOf = (row: Record<string, unknown> | undefined) => Number(row?.updatedAt ?? row?.createdAt ?? 0);

/**
 * merge: adds everything that's missing and, where a row exists on both sides, keeps the
 * newer version – nothing on this device is deleted.
 * replace: makes this device's notes exactly the backup (current data is backed up first).
 */
export async function importBackup(b: Backup, mode: 'merge' | 'replace'): Promise<{ added: number; updated: number; safetyBackup?: string }> {
  let safetyBackup: string | undefined;
  if (mode === 'replace') {
    const current = await createBackup();
    const res = await io.saveSafetyBackup(zipBackup(JSON.stringify(current)), backupFileName('before-import'));
    if (!res.ok) throw new Error(`Could not save a backup of the current notes first (${res.reason}). Nothing was changed.`);
    safetyBackup = res.location;
  }
  const tables = await io.prepareImport(b);
  let added = 0;
  let updated = 0;
  store.transaction(() => {
    if (mode === 'replace') {
      for (const t of TABLES) store.delTable(t);
    }
    for (const t of TABLES) {
      for (const [id, row] of Object.entries(tables[t] ?? {})) {
        const existing = store.hasRow(t, id) ? (store.getRow(t, id) as Record<string, unknown>) : undefined;
        if (!existing) {
          store.setRow(t, id, row);
          added++;
        } else if (versionOf(row) > versionOf(existing)) {
          store.setRow(t, id, row);
          updated++;
        } else if (t === 'spaces' && Number(row.primaryAt ?? 0) > Number(existing.primaryAt ?? 0)) {
          // Spaces carry no updatedAt: a star given later (in the backup) is the newer one, like in a sync merge.
          store.setCell(t, id, 'primaryAt', Number(row.primaryAt));
          updated++;
        }
      }
    }
    // Merging can leave a sub-page without an owner that points back (e.g. both sides turned the same block
    // into a page): re-home it instead of losing it.
    repairTree();
  });
  localStore.setValue('pristine', false);
  return { added, updated, safetyBackup };
}

// ---------- export & automatic daily backups ----------

export async function exportBackup() {
  const b = await createBackup();
  return io.exportFile(zipBackup(JSON.stringify(b, null, 1)), backupFileName('manual'));
}

function recordBackup(location: string) {
  deviceStore.setValues({
    ...deviceStore.getValues(),
    lastBackupAt: Date.now(),
    lastBackupLocation: location,
    lastAutoDay: dayKey(),
    backupDue: false,
  });
}

/**
 * Write a backup of every notebook into the backup folder now, one file each, named after the notebook. Automatic
 * backups are all kept: the app never deletes one. The open notebook is always written; another one is left out
 * when it holds no blocks or can't be read.
 */
export async function backUpNow(): Promise<{ ok: true; location: string } | { ok: false; reason: string }> {
  const d = new Date();
  let res: { ok: true; location: string } | { ok: false; reason: string } = { ok: false, reason: 'nothing to back up' };
  for (const nb of listNotebooks().length ? listNotebooks() : [{ id: currentNotebookId(), name: currentNotebookName() }]) {
    const open = nb.id === currentNotebookId();
    const saved = open ? null : await notebookStorage().read(nb.id).catch(() => null);
    const tables = open ? snapshotTables() : saved && pickTables(saved);
    if (!tables || (!open && !Object.keys(tables.blocks ?? {}).length)) continue;
    const b = await createBackup(tables);
    res = await io.writeToBackupFolder(zipBackup(JSON.stringify(b)), backupFileName('auto', d, nb.name));
    if (!res.ok) break;
  }
  if (res.ok) recordBackup(res.location);
  else deviceStore.setValue('backupDue', true);
  return res;
}

/** On the first app open of each day: write a backup into the backup folder. */
/**
 * Daily automatic backups are opt-in where they need a folder chosen first (desktop app, Chromium);
 * on phones the app's own Backups folder is always there, so they're on unless switched off.
 * Pass the stored `autoBackup` value (e.g. from useValue) to use it in a component.
 */
export function autoBackupOn(value: unknown = deviceStore.getValue('autoBackup')): boolean {
  if (io.folderKind === 'none') return false;
  return value === undefined ? io.folderKind === 'fixed' : value === true;
}

let dailyRun: Promise<void> | null = null;

/** Today's automatic backup, if it is on and still due. Called at start, hourly and when the app is shown again. */
export function runDailyBackup(): Promise<void> {
  // A check that overlaps one still running (e.g. the window shown while the hourly one writes) joins it.
  dailyRun ??= dailyBackup().finally(() => {
    dailyRun = null;
  });
  return dailyRun;
}

async function dailyBackup() {
  if (!autoBackupOn()) return;
  if (deviceStore.getValue('lastAutoDay') === dayKey()) return;
  if (store.getRowCount('blocks') === 0) return;
  if (!(await io.backupFolderReady())) {
    deviceStore.setValue('backupDue', true);
    return;
  }
  await backUpNow().catch((e) => {
    console.warn('Daily backup failed', e);
    deviceStore.setValue('backupDue', true);
  });
}

// ---------- before a new app version's first start ----------

/**
 * Whether this start needs a copy of the notes first. `recorded` is the version that last ran on this device
 * (device-local), `hasNotes` whether the saved notes hold any block. A first install has nothing saved yet, so it
 * makes none; an install from before versions were recorded (nothing recorded, but notes) makes one.
 */
export function preUpdateBackupNeeded(recorded: unknown, current: string, hasNotes: boolean): boolean {
  if (!current || !hasNotes) return false;
  return recorded !== current;
}

let preUpdateRun: Promise<void> | null = null;

/**
 * Call right after the saved notes are loaded, before anything can change them (tree repairs, the welcome space,
 * sync). When this app version differs from the one that last ran here, the notes are copied now and written a
 * moment later (the app is shown meanwhile): into the backup folder when there is one (iOS: always; desktop and
 * Chromium: once chosen), otherwise into the app's own storage, replacing the previous such copy. The version is
 * recorded only once the copy is safe – if writing fails, the next start tries again. Rejects on failure; never
 * call it in a way that blocks the app.
 */
export function startPreUpdateBackup(version: string, delayMs = 1000): Promise<void> {
  if (preUpdateRun) return preUpdateRun;
  const recorded = localStore.getValue('lastVersion');
  if (!version || recorded === version) return Promise.resolve();
  const tables = snapshotTables();
  if (!preUpdateBackupNeeded(recorded, version, Object.keys(tables.blocks ?? {}).length > 0)) {
    localStore.setValue('lastVersion', version); // first install or no notes: nothing to keep
    return Promise.resolve();
  }
  preUpdateRun = (async () => {
    await new Promise((r) => setTimeout(r, delayMs)); // let the app show first: zipping big notes takes a moment
    const data = zipBackup(JSON.stringify(await createBackup(tables)));
    const name = backupFileName(`before-${version.replace(/[^\w.-]/g, '-')}`);
    const inFolder = (await io.backupFolderReady())
      ? await io.writeToBackupFolder(data, name).catch((e) => ({ ok: false as const, reason: String(e) }))
      : null;
    if (inFolder?.ok) {
      deviceStore.setValues({ ...deviceStore.getValues(), lastBackupAt: Date.now(), lastBackupLocation: inFolder.location });
      localStore.setValue('lastVersion', version);
      return;
    }
    const kept = await io.keepPreUpdateCopy(data, storageNames(currentNotebookId()).preUpdateKey);
    if (!kept.ok) throw new Error(`Could not keep a copy of the notes before version ${version}: ${inFolder?.reason ?? kept.reason}`);
    localStore.setValues({ ...localStore.getValues(), preUpdateCopyAt: Date.now(), preUpdateCopyVersion: version, lastVersion: version });
  })().finally(() => {
    preUpdateRun = null;
  });
  return preUpdateRun;
}

/** The copy kept in the app's own storage before the last update, as backup JSON text; null if there is none. */
export async function readPreUpdateCopy(): Promise<string | null> {
  const bytes = await io.readPreUpdateCopy(storageNames(currentNotebookId()).preUpdateKey);
  return bytes ? readBackupFile(bytes) : null;
}

export const backupFolderKind = io.folderKind;
export const chooseBackupFolder = io.chooseFolder;
export const allowBackupFolder = io.requestFolderPermission;
/** Let the user pick a backup file (.zip, or an older .json) and return its JSON text; null if cancelled. */
export async function pickBackupText(): Promise<string | null> {
  const bytes = await io.pickFile();
  return bytes === null ? null : readBackupFile(bytes);
}
export const backupFolderLabel = io.currentFolderLabel;
