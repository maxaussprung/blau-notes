/**
 * Notebooks: a notebook is a whole set of spaces – one notes store (src/data/store.ts) with its own storage inside
 * the app. A window (or tab) shows exactly one notebook; switching loads the app again into the other one.
 *
 * The list of notebooks is device-local (the `notebooks` table of `deviceStore`, src/data/local.ts, saved in its own
 * small database `notit-notebooks`): { name, createdAt, order }. Nothing here syncs.
 *
 * The first notebook, "My notes" (id `main`), is the storage the app always had – IndexedDB `notit` / `notit-local`
 * on web and desktop, SQLite `notit.db` on phones – so nothing moves. Every other notebook gets its own databases
 * named after its id (`notit-nb-<id>`, storageNames()). Image files stay in one shared store for all notebooks:
 * they are named by their content (src/data/imageRefs.ts), so sharing them can't mix anything up.
 */
import type { MergeableContent, Store } from 'tinybase';
import { newId } from '@/lib/id';
import { deviceStore } from './local';

export const NOTEBOOKS = 'notebooks';
export const FIRST_NOTEBOOK_ID = 'main';
const FIRST_NOTEBOOK_NAME = 'My notes';
/** Longest notebook name (it has to fit the sidebar and a file name). */
const MAX_NAME_LENGTH = 60;
/** IndexedDB database of the device store (the list of notebooks and this device's settings). */
export const DEVICE_DB = 'notit-notebooks';

export type Notebook = { id: string; name: string; createdAt: number; order: number };

/** Where a notebook's data lives. */
export type StorageNames = {
  /** IndexedDB database of the notes (web and desktop). */
  notes: string;
  /** IndexedDB database of the notebook's device-local values (localStore). */
  local: string;
  /** localStorage key prefix of the unsaved-edits journals (src/data/persist.web.ts). */
  journalPrefix: string;
  /** Key of the copy kept before an update (IndexedDB `notit-handles`). */
  preUpdateKey: string;
  /** SQLite file on phones. */
  sqliteFile: string;
};

export function storageNames(id: string): StorageNames {
  if (id === FIRST_NOTEBOOK_ID) {
    return { notes: 'notit', local: 'notit-local', journalPrefix: 'notit-unsaved:', preUpdateKey: 'preUpdateCopy', sqliteFile: 'notit.db' };
  }
  const base = `notit-nb-${id}`;
  return {
    notes: base,
    local: `${base}-local`,
    journalPrefix: `${base}-unsaved:`,
    preUpdateKey: `preUpdateCopy:${id}`,
    sqliteFile: `${base}.db`,
  };
}

// ---------- the notebook this window shows ----------

let current = FIRST_NOTEBOOK_ID;
export const currentNotebookId = () => current;
export function setCurrentNotebook(id: string) {
  current = id;
}

// ---------- the list ----------

/** The first start of this version: the existing notes become "My notes". Later: nothing to do. */
export function ensureRegistry(now = Date.now()) {
  if (deviceStore.getRowCount(NOTEBOOKS) > 0) return;
  deviceStore.setRow(NOTEBOOKS, FIRST_NOTEBOOK_ID, { name: FIRST_NOTEBOOK_NAME, createdAt: now, order: 0 });
}

function rowOf(id: string): Notebook {
  const r = deviceStore.getRow(NOTEBOOKS, id);
  return { id, name: String(r.name ?? '') || 'Notebook', createdAt: Number(r.createdAt ?? 0), order: Number(r.order ?? 0) };
}

/** The notebooks of this device, in their order. */
export function listNotebooks(): Notebook[] {
  return deviceStore
    .getRowIds(NOTEBOOKS)
    .map(rowOf)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

export const hasNotebook = (id: string | null | undefined) => !!id && deviceStore.hasRow(NOTEBOOKS, id);
export const notebookName = (id: string) => (hasNotebook(id) ? rowOf(id).name : '');
export const currentNotebookName = () => notebookName(current) || FIRST_NOTEBOOK_NAME;

/** A name tidied: trimmed, inner spaces collapsed. */
const tidyName = (input: string) => input.trim().replace(/\s+/g, ' ');
/**
 * Two notebook names are the same when they match tidied and in any case ("my  NOTES" = "My notes"). Not
 * locale-dependent: every device must compare alike (the sync account's names, src/data/syncSettings.ts).
 */
export const nameKey = (input: string) => tidyName(input).toLowerCase();
/** The refusal for a name another notebook has already – here or in the sync account. */
export const nameTakenMessage = (name: string) => `There’s already a notebook called “${name}”.`;

/** A typed name, trimmed and checked: the name, or what's wrong in plain words. */
export function checkName(input: string, exceptId = ''): { name: string } | { error: string } {
  const name = tidyName(input);
  if (!name) return { error: 'Give the notebook a name.' };
  if ([...name].length > MAX_NAME_LENGTH) return { error: `That name is too long – at most ${MAX_NAME_LENGTH} characters.` };
  const taken = listNotebooks().find((n) => n.id !== exceptId && nameKey(n.name) === nameKey(name));
  if (taken) return { error: nameTakenMessage(taken.name) };
  return { name };
}

/**
 * `input` tidied, or – when `taken` says it is taken – the first free "name 2", "name 3", … (shortened to fit).
 * Depends on `taken` only, so devices that know the same names pick the same one.
 */
export function nextFreeName(input: string, taken: (name: string) => boolean): string {
  const base = [...(tidyName(input) || 'Notebook')].slice(0, MAX_NAME_LENGTH).join('');
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : ` ${n}`;
    const name = [...base].slice(0, MAX_NAME_LENGTH - suffix.length).join('').trimEnd() + suffix;
    if (!taken(name)) return name;
  }
}

/**
 * `name`, or – when another notebook here (not `exceptId`) has it already – the first free "name 2", "name 3", …
 * For names that come from elsewhere (sync), not typed ones: those are refused instead.
 */
export const uniqueNotebookName = (input: string, exceptId = '') => nextFreeName(input, (name) => 'error' in checkName(name, exceptId));

/**
 * Adds a notebook at the end of the list. Its storage is created when it is first opened (or written beforehand,
 * for a notebook that comes from sync – then with the `id` it has there).
 */
export function addNotebook(input: string, now = Date.now(), withId?: string): { id: string } | { error: string } {
  const checked = checkName(input);
  if ('error' in checked) return checked;
  if (withId && hasNotebook(withId)) return { error: 'That notebook is already on this device.' };
  const id = withId || newId();
  const order = Math.max(0, ...listNotebooks().map((n) => n.order)) + 1;
  deviceStore.setRow(NOTEBOOKS, id, { name: checked.name, createdAt: now, order });
  return { id };
}

/** Renames a notebook: null when done, else what's wrong. */
export function renameNotebook(id: string, input: string): string | null {
  if (!hasNotebook(id)) return 'That notebook is gone.';
  const checked = checkName(input, id);
  if ('error' in checked) return checked.error;
  deviceStore.setCell(NOTEBOOKS, id, 'name', checked.name);
  return null;
}

/** Takes a notebook off the list (never the last one). Its data is removed separately (src/data/notebookActions.ts). */
export function removeNotebook(id: string): boolean {
  if (!hasNotebook(id) || deviceStore.getRowCount(NOTEBOOKS) < 2) return false;
  deviceStore.delRow(NOTEBOOKS, id);
  if (deviceStore.getValue('lastNotebook') === id) deviceStore.setValue('lastNotebook', listNotebooks()[0].id);
  return true;
}

/**
 * Which notebook a window opens: the first of `wanted` that still exists (the one asked for in the address, the
 * one this window showed before a reload, the one opened last on this device), else the first in the list.
 */
export function chooseNotebook(wanted: (string | null | undefined)[]): string {
  ensureRegistry();
  return wanted.find((id) => hasNotebook(id)) ?? listNotebooks()[0].id;
}

/** Remembers the notebook opened last on this device (the next start opens it). */
export function rememberOpened(id: string) {
  deviceStore.setValue('lastNotebook', id);
}
export const lastOpenedNotebook = () => String(deviceStore.getValue('lastNotebook') ?? '') || null;

/** A notebook's name as part of a file name: letters and digits, the rest a dash ("My notes" → "My-notes"). */
export function fileLabel(name: string): string {
  const label = [...name.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')].slice(0, 40).join('');
  return label.replace(/-+$/, '') || 'notebook';
}

// ---------- settings that belong to the device, not to a notebook ----------

/** Values that were kept with the notes of "My notes" before there were notebooks and now belong to the device. */
const DEVICE_KEYS = ['sidebarWidth', 'autoBackup', 'backupDir', 'backupDirLabel', 'lastAutoDay', 'lastBackupAt', 'lastBackupLocation', 'backupDue'] as const;

/**
 * Once, when "My notes" is opened the first time with notebooks: its device values (sidebar width, backup settings)
 * become the device's, so nothing is lost. Values the device already has win.
 */
export function adoptDeviceValues(local: Store) {
  if (deviceStore.getValue('adoptedDeviceValues')) return;
  deviceStore.transaction(() => {
    for (const key of DEVICE_KEYS) {
      const v = local.getValue(key);
      if (v !== undefined && deviceStore.getValue(key) === undefined) deviceStore.setValue(key, v);
    }
    deviceStore.setValue('adoptedDeviceValues', true);
  });
}

// ---------- reading and removing other notebooks' data ----------

type Rows = Record<string, Record<string, string | number | boolean>>;
export type NotebookTables = Record<string, Rows>;

/** Platform storage (src/data/persist*.ts), handed over at start-up. */
export type NotebookStorage = {
  /** A notebook's saved notes (not the one open here); null if they can't be read. */
  read: (id: string) => Promise<NotebookTables | null>;
  /** Deletes a notebook's databases for good. */
  remove: (id: string) => Promise<void>;
  /** Saves notes as a notebook's (not the one open here) – a notebook that came from sync, before it is opened. */
  write: (id: string, content: MergeableContent) => Promise<void>;
};

let storage: NotebookStorage = {
  read: async () => null,
  write: async () => {
    throw new Error('Notebook storage is not ready.');
  },
  remove: async () => {
    throw new Error('Notebook storage is not ready.');
  },
};
export function setNotebookStorage(s: NotebookStorage) {
  storage = s;
}
export const notebookStorage = () => storage;
