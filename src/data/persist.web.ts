// Web / desktop: persist the notes store and the device-local store into IndexedDB.
import { getUniqueId, type MergeableChanges, type Store } from 'tinybase';
import { createIndexedDbPersister } from 'tinybase/persisters/persister-indexed-db';
import { localStore } from './local';
import { ownTransactionChanges, store } from './store';

type Persister = ReturnType<typeof createIndexedDbPersister>;
const LOADING = 1; // Status.Loading

/**
 * IndexedDB names of the notes and of the device-local store. Versions before the app was called Notit saved into
 * `notes-app` / `notes-app-local`: those databases are never read, moved or deleted – notes from then come back
 * through sync or by importing a backup (no data migration, by decision).
 */
export const NOTES_DB = 'notit';
export const LOCAL_DB = 'notit-local';

/** localStorage keys of the unsaved-edits journals, one per open tab / window. */
const JOURNAL_PREFIX = 'notit-unsaved:';

function storage(): globalThis.Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage blocked
  }
}

type Journal = { add: (changes: MergeableChanges) => void; mark: () => number; saved: (upTo: number) => void };

/**
 * The edits of this session that IndexedDB doesn't hold yet, written down synchronously in localStorage.
 * A save to IndexedDB is asynchronous (it opens the database first) and takes a moment; edits made meanwhile
 * wait for the next one. When the page goes away in that moment (reload, tab closed, phone kills the page) no new
 * write can start any more – without this, those last letters would be gone. The next start merges them back
 * (replayJournals). Entries are dropped once a save that includes them has finished.
 */
function createJournal(): Journal | undefined {
  const ls = storage();
  if (!ls) return undefined;
  const key = JOURNAL_PREFIX + getUniqueId();
  let seq = 0;
  let entries: [number, MergeableChanges][] = [];
  const write = () => {
    try {
      if (entries.length) ls.setItem(key, JSON.stringify(entries.map(([, c]) => c)));
      else ls.removeItem(key);
    } catch {
      // Full or blocked: the save to IndexedDB still runs as before. An older journal left behind is harmless –
      // merging keeps the newer stamp of every cell.
    }
  };
  return {
    add: (changes) => {
      entries.push([++seq, changes]);
      write();
    },
    mark: () => seq,
    saved: (upTo) => {
      if (!entries.length || entries[0][0] > upTo) return;
      entries = entries.filter(([n]) => n > upTo);
      write();
    },
  };
}

/**
 * Start: merges in the edits an earlier session wrote down but couldn't save. Merging is by each cell's stamp, so
 * an entry IndexedDB already has a newer version of changes nothing. Returns the keys to remove once saved.
 */
function replayJournals(): string[] {
  const ls = storage();
  if (!ls) return [];
  const keys: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const key = ls.key(i);
    if (key?.startsWith(JOURNAL_PREFIX)) keys.push(key);
  }
  for (const key of keys) {
    try {
      const entries = JSON.parse(ls.getItem(key) ?? '[]') as MergeableChanges[];
      store.transaction(() => entries.forEach((changes) => store.applyMergeableChanges(changes)));
    } catch {
      // Unreadable: nothing to merge.
    }
  }
  return keys;
}

/**
 * Saves after every change, but never queues more than one save behind the one in flight.
 * TinyBase's own auto-save queues a full write per transaction; with a few MB of notes each write
 * takes ~100 ms, so fast typing builds a backlog and a reload right after typing loses the tail.
 * Here the newest content is always at most one write away – and with a journal, kept in it until written.
 */
function coalescingSaver(s: Store, persister: Persister, journal?: Journal, saveFailures?: () => number) {
  let running: Promise<void> | null = null;
  let dirty = false;
  let destroyed = false;

  const flush = (): Promise<void> => {
    dirty = true;
    if (!running) {
      running = (async () => {
        try {
          while (dirty && !destroyed) {
            // TinyBase skips a save while it's loading; wait for the load to finish.
            if (persister.getStatus() === LOADING) {
              await new Promise((r) => setTimeout(r, 20));
              continue;
            }
            dirty = false;
            // Everything journaled so far is in this save (TinyBase reads the content when the write starts).
            const upTo = journal?.mark() ?? 0;
            const failures = saveFailures?.() ?? 0;
            await persister.save();
            if ((saveFailures?.() ?? 0) === failures) journal?.saved(upTo);
          }
        } finally {
          running = null;
        }
      })();
    }
    return running;
  };

  const listenerId = s.addDidFinishTransactionListener(() => {
    const [cells, values] = s.getTransactionChanges();
    if (!Object.keys(cells).length && !Object.keys(values).length) return;
    if (journal) {
      const own = ownTransactionChanges();
      if (own) journal.add(own);
    }
    void flush();
  });

  return {
    flush,
    pending: () => dirty || !!running,
    destroy: () => {
      destroyed = true;
      s.delListener(listenerId);
    },
  };
}

let flushAllNow: () => Promise<void> = async () => {};

/** Writes pending changes now (e.g. before the desktop app installs an update and restarts). */
export function saveNow(): Promise<void> {
  return flushAllNow();
}

/**
 * Starts loading and saving. Rejects when the saved notes can't be read or nothing can be written (storage
 * blocked, broken or full): the app must then not start as if it were empty, or the welcome space would be
 * saved over the notes.
 */
export async function startPersistence() {
  // TinyBase doesn't throw when a load fails: it reports the error here and carries on with an empty store.
  let starting = true;
  let failure: unknown;
  let errors = 0; // after the start: a save that reported one keeps its journal entries
  const onIgnoredError = (e: unknown) => {
    errors++;
    // A brand-new database has no object stores yet: that's "nothing saved yet", not a failure.
    if (starting && (e as { name?: string } | null)?.name !== 'NotFoundError') failure ??= e;
  };
  const persister = createIndexedDbPersister(store, NOTES_DB, undefined, onIgnoredError);
  const localPersister = createIndexedDbPersister(localStore, LOCAL_DB, undefined, onIgnoredError);
  const savers: ReturnType<typeof coalescingSaver>[] = [];
  const flushAll = () => Promise.all(savers.map((s) => s.flush())).then(() => {});
  try {
    if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available');
    // Load (and keep picking up other tabs' writes), then save on every change.
    await persister.startAutoLoad();
    await localPersister.startAutoLoad();
    if (failure) throw failure;
    // Edits an earlier session couldn't save before its page went away; written below, then forgotten.
    const replayed = replayJournals();
    savers.push(
      coalescingSaver(store, persister, createJournal(), () => errors),
      coalescingSaver(localStore, localPersister),
    );
    await flushAll();
    if (failure) throw failure;
    replayed.forEach((key) => storage()?.removeItem(key));
  } catch (e) {
    savers.forEach((s) => s.destroy());
    persister.destroy();
    localPersister.destroy();
    throw e;
  } finally {
    starting = false;
  }
  flushAllNow = flushAll;

  // Leaving the page (reload, tab close, app switch on phones): write right away. While a save is still in
  // flight a new one can't start before the page is gone – the journal keeps those edits for the next start.
  const onLeave = () => {
    if (savers.some((s) => s.pending())) void flushAll();
  };
  const onHide = () => {
    if (document.visibilityState === 'hidden') onLeave();
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onLeave);
  window.addEventListener('beforeunload', onLeave);

  // Desktop app: closing the window waits until the notes are written.
  let unlistenClose: (() => void) | undefined;
  const tauriWindow = (window as any).__TAURI__?.window;
  if (tauriWindow?.getCurrentWindow) {
    Promise.resolve(tauriWindow.getCurrentWindow().onCloseRequested(() => flushAll()))
      .then((u: () => void) => (unlistenClose = u))
      .catch(() => {});
  }

  return {
    destroy: () => {
      flushAllNow = async () => {};
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('beforeunload', onLeave);
      unlistenClose?.();
      savers.forEach((s) => s.destroy());
      persister.destroy();
      localPersister.destroy();
    },
  };
}
