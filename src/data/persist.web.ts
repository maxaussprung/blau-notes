// Web / desktop: persist the notes store and the device-local stores into IndexedDB.
import { createMergeableStore, getUniqueId, type MergeableChanges, type MergeableContent, type MergeableStore, type Store } from 'tinybase';
import { createIndexedDbPersister } from 'tinybase/persisters/persister-indexed-db';
import { deviceStore, localStore } from './local';
import { currentProfileId, DEVICE_DB, FIRST_PROFILE_ID, storageNames, type ProfileTables } from './profiles';
import { newerChanges } from './profileSync';
import { ownTransactionChanges, store } from './store';

const LOADING = 1; // Status.Loading

/**
 * IndexedDB names of the notes and of the device-local store of the first profile, "My notes" (the others':
 * storageNames() in src/data/profiles.ts). Versions before the app was called Notit saved into `notes-app` /
 * `notes-app-local`: those databases are never read, moved or deleted – notes from then come back through sync or
 * by importing a backup (no data migration, by decision).
 */
export const NOTES_DB = storageNames(FIRST_PROFILE_ID).notes;
export const LOCAL_DB = storageNames(FIRST_PROFILE_ID).local;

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
function createJournal(prefix: string): Journal | undefined {
  const ls = storage();
  if (!ls) return undefined;
  const key = prefix + getUniqueId();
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
function replayJournals(prefix: string): string[] {
  const ls = storage();
  if (!ls) return [];
  const keys: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const key = ls.key(i);
    // Only this profile's: another profile's journal waits for that profile (prefixes never overlap).
    if (key?.startsWith(prefix)) keys.push(key);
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
function coalescingSaver(s: Store, persister: { getStatus: () => number; save: () => Promise<unknown> }, journal?: Journal, saveFailures?: () => number) {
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

let beforeClose: () => void = () => {};
/** Desktop app: `fn` runs when the window is about to close, right before the last save (app/_layout.tsx). */
export function setBeforeWindowClose(fn: () => void) {
  beforeClose = fn;
}

/** Writes pending changes now (e.g. before the desktop app installs an update and restarts). */
export function saveNow(): Promise<void> {
  return flushAllNow();
}

/** How often a window looks at what other windows saved into the device store. */
const DEVICE_PULL_MS = 1000;

/**
 * Loads the device store (the list of profiles, this device's settings) and keeps it saved. Called before the
 * profile is opened: which one that is depends on it. Rejects when it can't be read.
 *
 * Several windows and tabs share it. TinyBase's own loading replaces the store with what was saved, so a window that
 * saved just before seeing another's new profile would drop it. Here every look at the saved store (once a second,
 * and right before each save) merges it in cell by cell instead, by the stamps of the mergeable store – nothing one
 * window wrote is lost to another's save.
 */
export async function startDevicePersistence(pullMs = DEVICE_PULL_MS) {
  let failure: unknown;
  let starting = true;
  const onIgnoredError = (e: unknown) => {
    if (starting && (e as { name?: string } | null)?.name !== 'NotFoundError') failure ??= e;
  };
  const persister = createIndexedDbPersister(deviceStore, DEVICE_DB, undefined, onIgnoredError);
  const pull = async () => {
    const saved = createMergeableStore();
    const reader = createIndexedDbPersister(saved, DEVICE_DB, undefined, onIgnoredError);
    try {
      await reader.load();
      deviceStore.applyMergeableChanges(saved.getMergeableContent());
    } finally {
      reader.destroy();
    }
  };
  try {
    if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available');
    await persister.load();
    if (failure) throw failure;
  } catch (e) {
    persister.destroy();
    throw e;
  } finally {
    starting = false;
  }
  const saver = coalescingSaver(deviceStore, {
    getStatus: () => persister.getStatus(),
    save: async () => {
      await pull();
      return persister.save();
    },
  });
  const timer = setInterval(() => void pull().catch(() => {}), pullMs);
  deviceFlush = saver.flush;
  devicePending = saver.pending;
  return {
    flush: saver.flush,
    destroy: () => {
      clearInterval(timer);
      deviceFlush = async () => {};
      devicePending = () => false;
      saver.destroy();
      persister.destroy();
    },
  };
}
let deviceFlush: () => Promise<void> = async () => {};
let devicePending = () => false;

/** A profile's saved notes, read once (not the open one: that is `store`); null when they can't be read. */
export async function readProfileTables(id: string): Promise<ProfileTables | null> {
  if (typeof indexedDB === 'undefined') return null;
  let failed = false;
  const s = createMergeableStore();
  const persister = createIndexedDbPersister(s, storageNames(id).notes, undefined, (e: unknown) => {
    if ((e as { name?: string } | null)?.name !== 'NotFoundError') failed = true;
  });
  try {
    await persister.load();
    return failed ? null : (s.getTables() as ProfileTables);
  } finally {
    persister.destroy();
  }
}

/**
 * Saves `content` as profile `id`'s notes in place of what was saved, and drops its unsaved-edits journals (they
 * belong to the notes replaced): the synced profile replacing this one's pages. Its window doesn't save meanwhile.
 */
export async function writeProfileContent(id: string, content: MergeableContent): Promise<void> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available');
  let failure: unknown;
  const s = createMergeableStore();
  s.setMergeableContent(content);
  const persister = createIndexedDbPersister(s, storageNames(id).notes, undefined, (e: unknown) => (failure ??= e));
  try {
    await persister.save();
    if (failure) throw failure;
  } finally {
    persister.destroy();
  }
  dropJournals(storageNames(id).journalPrefix);
}

/** Removes the unsaved-edits journals under `prefix` (one profile's). */
function dropJournals(prefix: string) {
  const ls = storage();
  if (!ls) return;
  const keys: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const key = ls.key(i);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  keys.forEach((k) => ls.removeItem(k));
}

/** Deletes a profile's databases and its unsaved-edits journals for good (never the open one). */
export async function removeProfileStorage(id: string): Promise<void> {
  const names = storageNames(id);
  for (const db of [names.notes, names.local]) {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.deleteDatabase(db);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
      // Another window still has it open: it closes it on the "versionchange" (TinyBase does), then this succeeds.
    });
  }
  dropJournals(names.journalPrefix);
}

/** How often a window looks at what other windows (of the same profile) saved into its notes. */
const NOTES_PULL_MS = 1000;

/**
 * Keeps `target` (the open profile) up to date with what other windows save into its database `dbName`: once every
 * `pullMs`, the saved notes are read into a scratch store and only what is newer there – cell by cell, by stamp – is
 * merged in. Nothing is ever replaced: TinyBase's own auto-load puts the saved copy in place of the store's content,
 * and since that copy is a moment old (it was read while keys were typed, or it is this window's own last save),
 * typed keys were lost – the text cut or letters gone, and saved like that.
 */
function pullSavedNotes(target: MergeableStore, dbName: string, pullMs: number) {
  const scratch = createMergeableStore();
  // Errors while looking are not this window's saves failing: ignored, the next look tries again.
  const reader = createIndexedDbPersister(scratch, dbName, undefined, () => {});
  let stopped = false;
  let running = false;
  const pull = async () => {
    if (running || stopped) return;
    running = true;
    try {
      await reader.load();
      if (stopped) return;
      const newer = newerChanges(scratch.getMergeableContent(), target.getMergeableContent());
      if (newer) target.applyMergeableChanges(newer);
    } catch {
      // Unreadable just now: the next look tries again.
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void pull(), pullMs);
  return {
    pull,
    stop: () => {
      stopped = true;
      clearInterval(timer);
      reader.destroy();
    },
  };
}

/**
 * Saves the open profile `target` into its database `dbName` without ever writing over what another window of the
 * same profile saved meanwhile: in one IndexedDB transaction, it reads what is saved, merges what is newer there into
 * `target` (cell by cell, by stamp) and writes the result – the same format TinyBase's persister writes. A plain save
 * writes this window's copy as it is, so a window that hadn't seen another's newest keys yet would put the older text
 * back on disk. Returns false when the database has no notes yet (TinyBase's own save then creates it).
 */
async function saveMerged(target: MergeableStore, dbName: string): Promise<boolean> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('The notes database is blocked'));
  });
  try {
    if (!Array.from(db.objectStoreNames).includes('m')) return false;
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('m', 'readwrite');
      const os = tx.objectStore('m');
      const read = os.getAll();
      read.onsuccess = () => {
        const saved = Object.fromEntries((read.result as { k: string; v: unknown }[]).map(({ k, v }) => [k, v]));
        if (saved.t && saved.v) {
          const copy = createMergeableStore();
          copy.setMergeableContent([saved.t, saved.v] as MergeableContent);
          const newer = newerChanges(copy.getMergeableContent(), target.getMergeableContent());
          if (newer) target.applyMergeableChanges(newer);
        }
        const [tables, values] = target.getMergeableContent();
        os.put({ k: 't', v: tables });
        os.put({ k: 'v', v: values });
      };
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('The notes could not be saved'));
    });
    return true;
  } finally {
    db.close();
  }
}

/**
 * Starts loading and saving the open profile (src/data/profiles.ts). Rejects when the saved notes can't be read
 * or nothing can be written (storage blocked, broken or full): the app must then not start as if it were empty, or
 * the welcome space would be saved over the notes.
 */
export async function startPersistence(profileId = currentProfileId(), pullMs = NOTES_PULL_MS) {
  const names = storageNames(profileId);
  // TinyBase doesn't throw when a load fails: it reports the error here and carries on with an empty store.
  let starting = true;
  let failure: unknown;
  let errors = 0; // after the start: a save that reported one keeps its journal entries
  const onIgnoredError = (e: unknown) => {
    errors++;
    // A brand-new database has no object stores yet: that's "nothing saved yet", not a failure.
    if (starting && (e as { name?: string } | null)?.name !== 'NotFoundError') failure ??= e;
  };
  const persister = createIndexedDbPersister(store, names.notes, undefined, onIgnoredError);
  const localPersister = createIndexedDbPersister(localStore, names.local, undefined, onIgnoredError);
  const savers: ReturnType<typeof coalescingSaver>[] = [];
  const flushAll = () => Promise.all([...savers.map((s) => s.flush()), deviceFlush()]).then(() => {});
  try {
    if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available');
    // Load, then save on every change, merging with what other windows saved (saveMerged); their saves are merged in
    // (pullSavedNotes below), never loaded over the notes. The device-local values are a plain store, written rarely:
    // those are taken as saved.
    await persister.load();
    await localPersister.startAutoLoad();
    if (failure) throw failure;
    // Edits an earlier session couldn't save before its page went away; written below, then forgotten.
    const replayed = replayJournals(names.journalPrefix);
    savers.push(
      coalescingSaver(
        store,
        {
          getStatus: () => persister.getStatus(),
          save: async () => {
            try {
              if (await saveMerged(store, names.notes)) return;
            } catch (e) {
              return onIgnoredError(e);
            }
            await persister.save();
          },
        },
        createJournal(names.journalPrefix),
        () => errors,
      ),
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
  const pulling = pullSavedNotes(store, names.notes, pullMs);

  // Leaving the page (reload, tab close, app switch on phones): write right away. While a save is still in
  // flight a new one can't start before the page is gone – the journal keeps those edits for the next start.
  const onLeave = () => {
    if (devicePending() || savers.some((s) => s.pending())) void flushAll();
  };
  const onHide = () => {
    if (document.visibilityState === 'hidden') onLeave();
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onLeave);
  window.addEventListener('beforeunload', onLeave);

  // Desktop app: closing the window waits until the notes are written (and what the app notes first – that this
  // window's profile isn't open any more – is written with them).
  let unlistenClose: (() => void) | undefined;
  const tauriWindow = (window as any).__TAURI__?.window;
  if (tauriWindow?.getCurrentWindow) {
    Promise.resolve(tauriWindow.getCurrentWindow().onCloseRequested(() => (beforeClose(), flushAll())))
      .then((u: () => void) => (unlistenClose = u))
      .catch(() => {});
  }

  return {
    destroy: () => {
      flushAllNow = async () => {};
      pulling.stop();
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
