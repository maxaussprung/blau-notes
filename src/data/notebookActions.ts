/**
 * What the notebook switcher does (src/ui/NotebookSwitcher.tsx): open another notebook in this window, make a new
 * one, delete one (after a backup of it). The list itself is src/data/notebooks.ts; how a window loads a notebook is
 * the app's business (src/lib/notebookWindows.ts), handed over with setNotebookApp().
 */
import * as io from '@/lib/backupIO';
import { zipBackup } from '@/lib/backupZip';
import { backupFileName, createBackup, pickTables } from './backup';
import { deviceStore } from './local';
import {
  addNotebook, currentNotebookId, hasNotebook, listNotebooks, NOTEBOOKS, notebookName, notebookStorage, rememberOpened,
  removeNotebook, type NotebookTables,
} from './notebooks';
import { store } from './store';

export type NotebookApp = {
  /** Saves what is pending and loads the app again with notebook `id` in this window. */
  open: (id: string) => Promise<void>;
  /** Stops saving the open notebook (it is about to be deleted); nothing pending is written any more. */
  leave: () => void;
  /** Writes the device store (the list of notebooks) now. */
  saveDevice: () => Promise<void>;
  wait: (ms: number) => Promise<void>;
};

let app: NotebookApp = {
  open: async () => {},
  leave: () => {},
  saveDevice: async () => {},
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
};
export function setNotebookApp(a: Partial<NotebookApp>) {
  app = { ...app, ...a };
}

/** How long other windows get to notice a deleted notebook and leave it before its data goes (they look every second). */
export const LEAVE_WAIT_MS = 2500;

/** Opens notebook `id` in this window (and remembers it as the one to open next time). */
export async function switchNotebook(id: string): Promise<void> {
  if (!hasNotebook(id) || id === currentNotebookId()) return;
  rememberOpened(id);
  await app.open(id);
}

/** "New notebook…": null when it was made (and is being opened), else what's wrong with the name. */
export async function createNotebook(name: string): Promise<string | null> {
  const res = addNotebook(name);
  if ('error' in res) return res.error;
  await switchNotebook(res.id);
  return null;
}

/** Pages in a notebook's tables (live and in the Trash, roots included). */
const pageCount = (tables: NotebookTables) => Object.keys(tables.pages ?? {}).length;

/** A notebook's notes: the open one from memory, another one from its storage (null when it can't be read). */
async function tablesOf(id: string): Promise<NotebookTables | null> {
  if (id === currentNotebookId()) return store.getTables() as NotebookTables;
  return notebookStorage().read(id).catch(() => null);
}

/** How many pages a notebook holds, for the question before deleting it (null when it can't be read). */
export async function notebookPageCount(id: string): Promise<number | null> {
  const tables = await tablesOf(id);
  return tables ? pageCount(tables) : null;
}

/** Plain-language question before deleting a notebook. */
export function deleteQuestion(name: string, pages: number | null): string {
  const what = pages === null ? '' : pages === 1 ? ' and its 1 page' : ` and all its ${pages} pages`;
  return `“${name}”${what} will be deleted from this device. A backup of it is saved first, so you can import it again later.`;
}

let deleting = '';
/** The notebook this window is deleting right now ('' if none): its own removal from the list is not a surprise. */
export const deletingNotebook = () => deleting;

/**
 * Deletes a notebook from this device: a backup of it is saved first (into the backup folder, else as a download or
 * a file you pick on desktop) – if that fails, nothing is deleted. Never the last notebook. Deleting the open one
 * opens another. Other windows showing it notice and leave it before its data is removed.
 *
 * Only this device's copy goes: a synced notebook stays on the server and on the other devices. Taking it off the
 * list stops its sync in every window at once (startSync in src/data/sync.ts follows the list), before its data is
 * removed, and nothing here makes it again – the server's copy is offered to download (notOnDevice).
 */
export async function deleteNotebook(id: string): Promise<{ ok: true; backup: string } | { ok: false; error: string }> {
  if (!hasNotebook(id)) return { ok: false, error: 'That notebook is already gone.' };
  if (listNotebooks().length < 2) return { ok: false, error: 'The last notebook can’t be deleted.' };
  const name = notebookName(id);
  const tables = await tablesOf(id);
  if (!tables) return { ok: false, error: `“${name}” couldn’t be read, so it wasn’t deleted.` };
  let saved: { ok: true; location: string } | { ok: false; reason: string };
  try {
    const backup = await createBackup(pickTables(tables));
    saved = await io.saveSafetyBackup(zipBackup(JSON.stringify(backup)), backupFileName('before-delete', new Date(), name));
  } catch (e) {
    saved = { ok: false, reason: String((e as Error)?.message ?? e) };
  }
  if (!saved.ok) return { ok: false, error: `The backup of “${name}” couldn’t be saved, so nothing was deleted.` };

  const open = id === currentNotebookId();
  deleting = id;
  try {
    removeNotebook(id);
    await app.saveDevice();
    if (open) app.leave();
    else await app.wait(LEAVE_WAIT_MS);
    await notebookStorage().remove(id);
  } finally {
    deleting = '';
  }
  if (open) {
    const next = listNotebooks()[0].id;
    rememberOpened(next);
    await app.open(next);
  }
  return { ok: true, backup: saved.location };
}

/**
 * Calls `onGone` when the open notebook is taken off the list by another window (deleted there). Returns the stop
 * function.
 */
export function watchOpenNotebookRemoved(onGone: () => void): () => void {
  const id = deviceStore.addRowListener(NOTEBOOKS, null, (_s, _t, rowId) => {
    if (rowId === currentNotebookId() && rowId !== deleting && !hasNotebook(rowId)) onGone();
  });
  return () => {
    deviceStore.delListener(id);
  };
}
