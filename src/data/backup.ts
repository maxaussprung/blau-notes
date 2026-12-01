/**
 * Backups: a single self-contained JSON file with all notes (spaces, pages, blocks, table cells)
 * and – on iOS/Android – the image files, embedded as base64.
 *
 * Import can MERGE (add missing rows, keep whichever version of a row is newer) or REPLACE
 * everything (after automatically backing up the current data first).
 */
import { Platform } from 'react-native';
import * as io from '@/lib/backupIO';
import { localStore } from './local';
import { store } from './store';

export const BACKUP_FORMAT = 1;
// `feedback` is legacy (feedback now goes to GitHub Issues): kept so leftover rows survive
// backups and older backups that contain it still restore. `tableRows/Cols/Cells` hold table blocks'
// content (older versions ignore them on import).
const TABLES = ['spaces', 'pages', 'blocks', 'tableRows', 'tableCols', 'tableCells', 'feedback'] as const;
const KEEP_AUTO_BACKUPS = 30;

type Rows = Record<string, Record<string, string | number | boolean>>;

// The app was called Simple Notes before it became Blau Notes. Backups keep `app: 'simple-notes'` as their format
// magic so older versions can still import new backups; imports accept both names.
const BACKUP_MAGIC = 'simple-notes';
const ACCEPTED_MAGIC = [BACKUP_MAGIC, 'blau-notes'];

export type Backup = {
  app: typeof BACKUP_MAGIC;
  format: number;
  createdAt: string;
  tables: Partial<Record<(typeof TABLES)[number], Rows>>;
  /** iOS/Android image files ("images/<name>") as base64. */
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
};

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export function backupFileName(kind: 'auto' | 'manual' | 'before-import', d = new Date()) {
  return `blau-notes-${kind}-${dayKey(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.json`;
}

export async function createBackup(): Promise<Backup> {
  const all = store.getTables() as Record<string, Rows>;
  const tables: Backup['tables'] = {};
  for (const t of TABLES) tables[t] = all[t] ?? {};
  const images = await io.collectImages(tables.blocks ?? {});
  return {
    app: BACKUP_MAGIC,
    format: BACKUP_FORMAT,
    createdAt: new Date().toISOString(),
    tables,
    ...(Object.keys(images).length ? { images } : {}),
  };
}

export function summarize(b: Backup): BackupSummary {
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
  };
}

/** Parse and validate a backup file's text. */
export function parseBackup(text: string): { ok: true; backup: Backup; summary: BackupSummary } | { ok: false; error: string } {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file is not valid JSON.' };
  }
  if (!data || !ACCEPTED_MAGIC.includes(data.app) || typeof data.tables !== 'object') {
    return { ok: false, error: 'This is not a Blau Notes backup.' };
  }
  if (typeof data.format !== 'number' || data.format > BACKUP_FORMAT) {
    return { ok: false, error: 'This backup was made by a newer version of the app. Please update first.' };
  }
  for (const t of TABLES) {
    const rows = data.tables[t];
    if (rows === undefined) continue;
    if (typeof rows !== 'object' || Array.isArray(rows)) return { ok: false, error: `The backup's "${t}" data is damaged.` };
    for (const row of Object.values(rows)) {
      if (!row || typeof row !== 'object') return { ok: false, error: `The backup's "${t}" data is damaged.` };
      for (const v of Object.values(row as object)) {
        if (!['string', 'number', 'boolean'].includes(typeof v)) return { ok: false, error: `The backup's "${t}" data is damaged.` };
      }
    }
  }
  const backup = data as Backup;
  return { ok: true, backup, summary: summarize(backup) };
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
    const res = await io.saveSafetyBackup(JSON.stringify(current), backupFileName('before-import'));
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
        }
      }
    }
  });
  localStore.setValue('pristine', false);
  return { added, updated, safetyBackup };
}

// ---------- export & automatic daily backups ----------

export async function exportBackup() {
  const b = await createBackup();
  return io.exportFile(JSON.stringify(b, null, 1), backupFileName('manual'));
}

function recordBackup(location: string) {
  localStore.setValues({
    ...localStore.getValues(),
    lastBackupAt: Date.now(),
    lastBackupLocation: location,
    lastAutoDay: dayKey(),
    backupDue: false,
  });
}

/** Write a backup into the backup folder now. */
export async function backUpNow(): Promise<{ ok: true; location: string } | { ok: false; reason: string }> {
  const b = await createBackup();
  const res = await io.writeToBackupFolder(JSON.stringify(b), backupFileName('auto'), KEEP_AUTO_BACKUPS);
  if (res.ok) recordBackup(res.location);
  else localStore.setValue('backupDue', true);
  return res;
}

/** On the first app open of each day: write a backup into the backup folder. */
export async function runDailyBackup() {
  if (localStore.getValue('autoBackup') === false) return;
  if (localStore.getValue('lastAutoDay') === dayKey()) return;
  if (store.getRowCount('blocks') === 0) return;
  if (!(await io.backupFolderReady())) {
    localStore.setValue('backupDue', true);
    return;
  }
  await backUpNow().catch((e) => {
    console.warn('Daily backup failed', e);
    localStore.setValue('backupDue', true);
  });
}

export const backupFolderKind = io.folderKind;
export const chooseBackupFolder = io.chooseFolder;
export const allowBackupFolder = io.requestFolderPermission;
export const pickBackupText = io.pickFile;
export const isNative = Platform.OS !== 'web';
export const backupFolderLabel = io.currentFolderLabel;
