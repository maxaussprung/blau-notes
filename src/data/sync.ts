/**
 * The app's sync: this device's sync account (a sync key on a server, src/data/syncSettings.ts) and the notebooks
 * that sync through it, end-to-end encrypted (src/data/syncClient.ts, src/data/notebookSync.ts). Devices stay fully
 * usable offline and catch up whenever they reconnect.
 *
 * - Settings → Sync account: turnOnSync() (a new key or one from another device), turnOffSync(), deleteEverything(),
 *   syncUsage().
 * - Per notebook: setNotebookSync() (on: the notebook is made on the server), renameEverywhere() / renameOnServer()
 *   (after a rename here: on all devices; offline, it goes up when sync next connects), deleteOnServer();
 *   names are unique within the account (see dedupeAccountNames in src/data/syncSettings.ts);
 *   "New notebook… → From sync": notebooksToDownload(), downloadNotebook().
 * - startSync(): the window's live sync of the notebook it shows, while sync is on and that notebook syncs. A
 *   window shows one notebook, so a notebook syncs whenever it is open somewhere.
 */
import { createMergeableStore } from 'tinybase';
import { newId } from '@/lib/id';
import { imageStore } from '@/lib/imageStore';
import { parseSyncKey } from '@/lib/syncKey';
import { dropPristineSeed } from './firstRun';
import { repairTree, treeNeedsRepair } from './model';
import { deviceStore, setSyncStatus } from './local';
import {
  checkName, currentNotebookId, hasNotebook, nameTakenMessage, notebookName, notebookStorage, NOTEBOOKS, renameNotebook,
} from './notebooks';
import { store } from './store';
import { checkServer, connect, SyncError, type SyncAccount } from './syncClient';
import {
  accountFreeName, accountNameTaken, addFromSync, clearDeviceSync, dedupeAccountNames, deviceSync, markLocalOnly,
  markRenamePending, markSynced, notebookSyncId, notOnDevice, pendingRenames, reconcileRemote, renameSent,
  saveDeviceSync, serverIdFor, type DeviceSync,
} from './syncSettings';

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

// ---------- the account (one per window, opened when first needed) ----------

let options: { fetch?: typeof fetch } = {};
/** Checks only: another fetch (e.g. one that counts calls). */
export function setSyncFetch(f: typeof fetch | undefined) {
  options = { fetch: f };
}

let account: { config: string; promise: Promise<SyncAccount> } | null = null;
const configKey = (c: DeviceSync) => `${c.server}\n${c.key}`;

/** The account of this device's sync key, connected once and kept; rejects with a SyncError. */
function openAccount(): Promise<SyncAccount> {
  const c = deviceSync();
  if (!c) return Promise.reject(new SyncError('invalid-key', 'Sync is off on this device. Turn it on in Settings → Sync account.'));
  if (account?.config !== configKey(c)) {
    closeAccount();
    const promise = connect(c.server, c.key, options);
    account = { config: configKey(c), promise };
    // A failed connection is tried again next time.
    promise.catch(() => {
      if (account?.promise === promise) account = null;
    });
  }
  return account.promise;
}

function closeAccount() {
  const a = account;
  account = null;
  a?.promise.then((x) => x.close(), () => {});
}

/** A failure as a message to show: SyncError messages are plain language already. */
const messageOf = (e: unknown) =>
  e instanceof SyncError ? e.message : 'That didn’t work. Check your connection and try again.';

/** Before new words are shown (`create`) or asked for: is the server there? Null when it is, else what's wrong. */
export async function checkSyncServer(server: string, create: boolean): Promise<string | null> {
  try {
    await checkServer(server, { create, ...options });
    return null;
  } catch (e) {
    return messageOf(e);
  }
}

/**
 * Turns sync on for this device: with `create`, a new sync key gets its account on `server`; without, the key must
 * be known there already (entered from another device). Null when done, else what's wrong in plain words.
 */
export async function turnOnSync(server: string, words: string, create: boolean): Promise<string | null> {
  const parsed = parseSyncKey(words);
  if ('error' in parsed) return parsed.error;
  let a: SyncAccount;
  try {
    a = await connect(server, parsed.words, { create, ...options });
  } catch (e) {
    if (e instanceof SyncError && e.kind === 'unknown-key') {
      return 'This sync key isn’t known on this server. Check the words – or the server, if you use your own.';
    }
    return messageOf(e);
  }
  closeAccount();
  saveDeviceSync(a.server, parsed.words);
  account = { config: configKey({ server: a.server, key: parsed.words }), promise: Promise.resolve(a) };
  return null;
}

/** Sync off on this device: every notebook stays here as it is; the server keeps its copy for other devices. */
export function turnOffSync() {
  closeAccount();
  clearDeviceSync();
}

/** Deletes the account and everything stored for it on the server, then turns sync off here. Null when done. */
export async function deleteEverything(): Promise<string | null> {
  try {
    await (await openAccount()).deleteAccount();
  } catch (e) {
    return messageOf(e);
  }
  turnOffSync();
  return null;
}

/** How much of the account's space is used: { used, quota } in bytes, or what's wrong. */
export async function syncUsage(): Promise<{ used: number; quota: number } | { error: string }> {
  try {
    const u = await (await openAccount()).usage();
    return { used: u.used, quota: u.quota };
  } catch (e) {
    return { error: messageOf(e) };
  }
}

// ---------- notebooks ----------

/**
 * A notebook's sync switch. On: the notebook is made on the server (its name encrypted) and syncs from now on. Off:
 * it is removed from the server – a notebook syncs on all devices or none – and stays here, only on this device;
 * other devices keep their copy, which stops syncing (reconcileRemote). Null when done, else what's wrong (then
 * nothing changed).
 */
export async function setNotebookSync(id: string, on: boolean): Promise<string | null> {
  if (!hasNotebook(id)) return 'That notebook is gone.';
  if (!on) {
    const syncId = notebookSyncId(id);
    if (syncId) {
      try {
        await (await openAccount()).deleteRemoteNotebook(syncId);
      } catch (e) {
        // Already gone from the server (another device removed it): nothing left to remove.
        if (!(e instanceof SyncError && e.kind === 'gone')) return messageOf(e);
      }
    }
    markLocalOnly(id);
    return null;
  }
  const syncId = serverIdFor(id);
  const before = notebookName(id);
  try {
    const a = await openAccount();
    // Names are unique within the account: a name it has already goes up as the next free one, here too.
    const name = accountFreeName(id, await a.listNotebooks());
    if (name !== before) renameNotebook(id, name);
    try {
      await a.createRemoteNotebook(name, syncId);
    } catch (e) {
      if (name !== before) renameNotebook(id, before);
      throw e;
    }
    markSynced(id, syncId, name);
  } catch (e) {
    return messageOf(e);
  }
  return null;
}

/**
 * Renames a notebook (src/data/notebooks.ts renameNotebook) – a synced one on all devices, so its new name must be
 * free in the whole sync account, not only here (when the server can't be reached that is checked later: a clash
 * is then fixed like any other, dedupeAccountNames). Null when done, else what's wrong (nothing changed). The new
 * name then goes up in the background (renameOnServer); `onServerError` hears if that fails for another reason
 * than the server being away.
 */
export async function renameEverywhere(id: string, input: string, onServerError?: (problem: string) => void): Promise<string | null> {
  const checked = checkName(input, id);
  if ('error' in checked) return checked.error;
  const syncId = notebookSyncId(id);
  if (syncId) {
    try {
      const taken = accountNameTaken(await (await openAccount()).listNotebooks(), checked.name, syncId);
      if (taken !== null) return nameTakenMessage(taken);
    } catch (e) {
      if (!(e instanceof SyncError && e.kind === 'offline')) return messageOf(e);
    }
  }
  const before = notebookName(id);
  const problem = renameNotebook(id, checked.name);
  if (problem) return problem;
  if (syncId && notebookName(id) !== before) void renameOnServer(id).then((p) => p && onServerError?.(p));
  return null;
}

/**
 * After a rename here: a synced notebook gets its new name on the server too, so every device shows it. When the
 * server can't be reached the name stays pending and goes up when sync next connects (catchUp) – no error for that.
 * Null when done or pending, else what's wrong (it stays pending and is tried again).
 */
export async function renameOnServer(id: string): Promise<string | null> {
  const syncId = notebookSyncId(id);
  if (!syncId) return null;
  markRenamePending(id);
  const name = notebookName(id);
  try {
    await (await openAccount()).renameRemoteNotebook(syncId, name);
  } catch (e) {
    return e instanceof SyncError && e.kind === 'offline' ? null : messageOf(e);
  }
  renameSent(id, name);
  return null;
}

/**
 * Once connected: sends the names of notebooks renamed here while the server couldn't be reached (only those still
 * on the server – one deleted meanwhile isn't made again), then brings the account's list into this device's
 * (reconcileRemote). Returns the account's notebooks, with the names just sent.
 */
async function catchUp(a: SyncAccount, live: () => boolean = () => true) {
  const remote = await a.listNotebooks();
  const sent = new Map<string, string>();
  for (const id of pendingRenames()) {
    const syncId = notebookSyncId(id);
    if (!remote.some((r) => r.id === syncId)) continue;
    const name = notebookName(id);
    try {
      await a.renameRemoteNotebook(syncId, name);
      renameSent(id, name);
      sent.set(syncId, name);
    } catch {
      // Stays pending: tried again next time.
    }
  }
  let list = remote.map((r) => (sent.has(r.id) ? { ...r, name: sent.get(r.id)! } : r));
  // Names the account has twice (two devices turned sync on at once): the later ones are renamed, the same way on
  // every device (dedupeAccountNames). One that can't be sent now is worked out again next time.
  for (const { id, name } of dedupeAccountNames(list)) {
    try {
      await a.renameRemoteNotebook(id, name);
      list = list.map((r) => (r.id === id ? { ...r, name } : r));
    } catch {
      // Tried again on the next catch-up.
    }
  }
  if (live()) reconcileRemote(list);
  return list;
}

/** Deletes a notebook from the server, with its history and images (other devices keep their copy). Null when done. */
export async function deleteOnServer(syncId: string): Promise<string | null> {
  try {
    await (await openAccount()).deleteRemoteNotebook(syncId);
  } catch (e) {
    return messageOf(e);
  }
  return null;
}

/** The account's notebooks that aren't on this device yet, by name; or what's wrong. */
export async function notebooksToDownload(): Promise<{ id: string; name: string }[] | { error: string }> {
  try {
    return notOnDevice(await catchUp(await openAccount()));
  } catch (e) {
    return { error: messageOf(e) };
  }
}

/**
 * "From sync": downloads the account's notebook `remote` into a new notebook on this device (with the same id and
 * name; a name already taken here gets a number), syncing from then on. `onProgress` gets 0…1 while it downloads.
 * Returns the local id (open it next), or what's wrong – then nothing was added.
 */
export async function downloadNotebook(
  remote: { id: string; name: string },
  onProgress?: (fraction: number) => void,
): Promise<{ id: string } | { error: string }> {
  try {
    const a = await openAccount();
    const notes = createMergeableStore();
    await new Promise<void>((resolve, reject) => {
      const sync = a.syncNotebook(remote.id, notes, {
        onProgress: (done, total) => onProgress?.(total ? done / total : 1),
        onMerged: (first) => {
          if (!first) return;
          sync.stop();
          resolve();
        },
        onStatus: (status, detail, kind) => {
          if (status !== 'offline' && status !== 'refused' && status !== 'error') return;
          sync.stop();
          reject(new SyncError((kind || 'server') as never, detail));
        },
      });
    });
    onProgress?.(1);
    // Written first, under the id it will have: the notebook shows in the list only once its notes are there.
    const localId = hasNotebook(remote.id) ? newId() : remote.id;
    await notebookStorage().write(localId, notes.getMergeableContent());
    addFromSync(remote, localId);
    return { id: localId };
  } catch (e) {
    return { error: messageOf(e) };
  }
}

// ---------- the live sync of the notebook open in this window ----------

export type StartSyncOptions = {
  /** Waits before connecting again after a failure (doubling). */
  minRetryMs?: number;
  maxRetryMs?: number;
  /** Passed on to the notebook sync (checks). */
  debounceMs?: number;
};

/**
 * Keeps the open notebook in sync while sync is on and the notebook syncs – starting, stopping or switching as the
 * settings change (also from another window). Status (src/data/local.ts): connecting → syncing → synced; offline
 * when the server can't be reached; refused when it doesn't know the key; error (with the kind, e.g. full) for
 * anything else; off when the notebook doesn't sync. Returns the stop function.
 */
export function startSync(o: StartSyncOptions = {}): () => void {
  let running: { want: string; stop: () => void } | null = null;
  const want = () => {
    const c = deviceSync();
    const syncId = notebookSyncId(currentNotebookId());
    return c && syncId ? `${configKey(c)}\n${syncId}` : '';
  };
  const update = () => {
    const w = want();
    if (w === (running?.want ?? '')) return;
    running?.stop();
    running = w ? { want: w, stop: syncOpenNotebook(notebookSyncId(currentNotebookId()), o) } : null;
    if (!w) setSyncStatus('off');
  };
  const listeners = [
    deviceStore.addValuesListener(update),
    deviceStore.addRowListener(NOTEBOOKS, null, update),
  ];
  update();
  return () => {
    listeners.forEach((l) => deviceStore.delListener(l));
    running?.stop();
    running = null;
    setSyncStatus('off');
  };
}

/** Syncs the open notebook (`store`) as `syncId` until the returned stop function is called. */
function syncOpenNotebook(syncId: string, o: StartSyncOptions): () => void {
  const minRetry = o.minRetryMs ?? 1000;
  const maxRetry = o.maxRetryMs ?? 30_000;
  let stopped = false;
  let stopSync: (() => void) | undefined;
  let unlisten: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = minRetry;
  const repair = liveRepair();
  setSyncStatus('connecting');

  const reconcile = (a: SyncAccount) => catchUp(a, () => !stopped).then(() => {}, () => {});

  async function begin() {
    try {
      const a = await openAccount();
      if (stopped) return;
      // Renames and deletions made on other devices reach this device's list; renames made here while offline go up.
      void reconcile(a);
      unlisten = a.onNotebooksChanged(() => void reconcile(a));
      const sync = a.syncNotebook(syncId, store, {
        debounceMs: o.debounceMs,
        images: imageStore ? { local: imageStore } : null,
        onStatus: (status, detail, kind) => {
          if (stopped) return;
          // Deleted on the server (from another device): this device keeps it, local only.
          if (kind === 'gone') return void reconcile(a);
          setSyncStatus(status, detail, kind);
          // Back in touch with the server: a rename made here meanwhile goes up now.
          if (status === 'synced' && pendingRenames().length) void reconcile(a);
        },
        onMerged: (first) => {
          if (stopped) return;
          if (!first) return repair.schedule();
          // Other devices' changes are merged in now: fix what the merge broke (e.g. a sub-page left without owner),
          // and a fresh device's untouched welcome space makes way for the account's notes (src/data/firstRun.ts).
          repairTree();
          dropPristineSeed();
        },
      });
      stopSync = () => sync.stop();
    } catch (err) {
      if (stopped) return;
      const e = err as { kind?: string; message?: string };
      const kind = e.kind ?? '';
      if (kind === 'offline') setSyncStatus('offline', e.message ?? '', kind);
      else if (kind === 'unknown-key') setSyncStatus('refused', e.message ?? '', kind);
      else setSyncStatus('error', e.message || 'Sync couldn’t start. It is tried again in the background.', kind);
      if (kind === 'invalid-key' || kind === 'invalid-address') return;
      // A server that takes no new keys or a rate limit won't change soon: try again only now and then.
      const slow = kind === 'rate-limited' || kind === 'closed' || kind === 'unknown-key';
      timer = setTimeout(() => void begin(), slow ? maxRetry : wait);
      wait = Math.min(wait * 2, maxRetry);
    }
  }
  void begin();

  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    repair.stop();
    unlisten?.();
    stopSync?.();
  };
}
