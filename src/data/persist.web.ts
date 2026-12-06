// Web / desktop: persist the notes store and the device-local store into IndexedDB.
import type { Store } from 'tinybase';
import { createIndexedDbPersister } from 'tinybase/persisters/persister-indexed-db';
import { localStore } from './local';
import { store } from './store';

type Persister = ReturnType<typeof createIndexedDbPersister>;
const LOADING = 1; // Status.Loading

/**
 * Saves after every change, but never queues more than one save behind the one in flight.
 * TinyBase's own auto-save queues a full write per transaction; with a few MB of notes each write
 * takes ~100 ms, so fast typing builds a backlog and a reload right after typing loses the tail.
 * Here the newest content is always at most one write away.
 */
function coalescingSaver(s: Store, persister: Persister) {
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
            await persister.save();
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
    if (Object.keys(cells).length || Object.keys(values).length) void flush();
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
  const onIgnoredError = (e: unknown) => {
    // A brand-new database has no object stores yet: that's "nothing saved yet", not a failure.
    if (starting && (e as { name?: string } | null)?.name !== 'NotFoundError') failure ??= e;
  };
  // Database names predate the Blau Notes name; changing them would orphan everyone's notes.
  const persister = createIndexedDbPersister(store, 'notes-app', undefined, onIgnoredError);
  const localPersister = createIndexedDbPersister(localStore, 'notes-app-local', undefined, onIgnoredError);
  const savers: ReturnType<typeof coalescingSaver>[] = [];
  const flushAll = () => Promise.all(savers.map((s) => s.flush())).then(() => {});
  try {
    if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available');
    // Load (and keep picking up other tabs' writes), then save on every change.
    await persister.startAutoLoad();
    await localPersister.startAutoLoad();
    if (failure) throw failure;
    savers.push(coalescingSaver(store, persister), coalescingSaver(localStore, localPersister));
    await flushAll();
    if (failure) throw failure;
  } catch (e) {
    savers.forEach((s) => s.destroy());
    persister.destroy();
    localPersister.destroy();
    throw e;
  } finally {
    starting = false;
  }
  flushAllNow = flushAll;

  // Leaving the page (reload, tab close, app switch on phones): write right away. A write started
  // here gets committed by the browser even while the page unloads.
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
