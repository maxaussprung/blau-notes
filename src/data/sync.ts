/**
 * The app's sync: this device's notes (the one store, src/data/store.ts) synced through the end-to-end encrypted
 * sync server with a sync key (src/data/syncClient.ts, src/data/notebookSync.ts). Devices stay fully usable offline
 * and catch up whenever they reconnect.
 *
 * Until the app has several notebooks and its own sync screens, the saved settings (server address, and the sync
 * key in the "access key" field; the user name is no longer used) sync the store as the account's first notebook,
 * creating the account and the notebook when there are none yet.
 */
import { imageStore } from '@/lib/imageStore';
import { dropPristineSeed } from './firstRun';
import { repairTree, treeNeedsRepair } from './model';
import { localStore, setSyncStatus } from './local';
import { store } from './store';
import { connect, normalizeServer, type SyncAccount } from './syncClient';

export { normalizeServer };

export type SyncConfig = { server: string; user: string; key: string };

/** The rule for the user name field in Settings (kept until sync has its own screens; the name isn't sent). */
export const USER_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export function getSyncConfig(): SyncConfig | null {
  const server = String(localStore.getValue('syncServer') ?? '').trim();
  const user = String(localStore.getValue('syncUser') ?? '').trim().toLowerCase();
  const key = String(localStore.getValue('syncKey') ?? '').trim();
  return server && user && key ? { server, user, key } : null;
}

/** Quiet time after the last merged change before the tree is checked (see liveRepair). */
const LIVE_REPAIR_DELAY_MS = 1500;

/**
 * During a live session other devices' changes keep arriving. A merge can break the tree (e.g. a sub-page left
 * without owner block, hidden until the next repair), so check it once the changes have settled and repair only
 * when something is actually broken. repairTree() derives the ids of rows it creates from what it fixes, so two
 * devices repairing the same merge at once write the same rows and converge.
 *
 * The repair is a plain store transaction, not a local edit: it must stay outside the editor's undo history
 * (src/editor/undo.ts records local edits only).
 */
export function liveRepair(delayMs = LIVE_REPAIR_DELAY_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    timer = undefined;
    if (treeNeedsRepair()) repairTree();
  };
  return {
    /** Call for every incoming change; the check runs `delayMs` after the last one. */
    schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, delayMs);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
  };
}

export type StartSyncOptions = {
  fetch?: typeof fetch;
  /** Waits before connecting again after a failure (doubling). */
  minRetryMs?: number;
  maxRetryMs?: number;
  /** Passed on to the notebook sync (tests). */
  debounceMs?: number;
};

/**
 * Starts syncing and returns the stop function right away (safe to call while still connecting).
 * Status: connecting → syncing → synced; offline when the server can't be reached; refused when the sync key isn't
 * known there; error for an invalid address or key, a full server or anything else (with a plain-language detail);
 * off once stopped.
 */
export function startSync(c: SyncConfig, o: StartSyncOptions = {}): () => void {
  const n = normalizeServer(c.server);
  if (!('url' in n)) {
    setSyncStatus('error', 'The server address isn’t valid. Check it in Settings.');
    return () => setSyncStatus('off');
  }
  const server = n.url;
  const minRetry = o.minRetryMs ?? 1000;
  const maxRetry = o.maxRetryMs ?? 30_000;
  let stopped = false;
  let account: SyncAccount | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = minRetry;
  const repair = liveRepair();
  setSyncStatus('connecting');

  async function begin() {
    try {
      const a = await connect(server, c.key, { create: true, fetch: o.fetch });
      if (stopped) return a.close();
      account = a;
      const notebooks = await a.listNotebooks();
      if (stopped) return;
      const id = notebooks[0]?.id ?? (await a.createRemoteNotebook('Notes')).id;
      if (stopped) return;
      a.syncNotebook(id, store, {
        debounceMs: o.debounceMs,
        images: imageStore ? { local: imageStore } : null,
        onStatus: (status, detail) => !stopped && setSyncStatus(status, detail),
        onMerged: (first) => {
          if (stopped) return;
          if (!first) return repair.schedule();
          // Other devices' changes are merged in now: fix what the merge broke (e.g. a sub-page left without owner),
          // and a fresh device's untouched welcome space makes way for the account's notes (src/data/firstRun.ts).
          repairTree();
          dropPristineSeed();
        },
      });
    } catch (err) {
      if (stopped) return;
      const e = err as { kind?: string; message?: string };
      account?.close();
      account = null;
      if (e.kind === 'invalid-key') return setSyncStatus('error', e.message ?? '');
      if (e.kind === 'offline') setSyncStatus('offline', e.message ?? '');
      else if (e.kind === 'unknown-key') setSyncStatus('refused', e.message ?? '');
      else setSyncStatus('error', e.message || 'Sync couldn’t start. It is tried again in the background.');
      // A server that takes no new keys or a rate limit won't change soon: try again only now and then.
      const slow = e.kind === 'rate-limited' || e.kind === 'closed';
      timer = setTimeout(() => void begin(), slow ? maxRetry : wait);
      wait = Math.min(wait * 2, maxRetry);
    }
  }
  void begin();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    repair.stop();
    account?.close();
    setSyncStatus('off');
  };
}
