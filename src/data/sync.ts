/**
 * The app's sync. Sync belongs to a profile: one sync key = one profile (src/data/syncSettings.ts). The open profile
 * syncs end-to-end encrypted (src/data/syncClient.ts, src/data/profileSync.ts) while it has a key; devices stay fully
 * usable offline and catch up whenever they reconnect.
 *
 * - Settings → Sync: turnOnSync() – a new key uploads this profile; a key from another device brings that device's
 *   profile here, in place of this one's pages (asked first when it has pages of its own, after a backup) –,
 *   turnOffSync(), deleteEverything(), syncUsage().
 * - startSync(): the window's live sync of the profile it shows, while that profile has a key. A window shows one
 *   profile, so two windows with different profiles sync independently (or not at all).
 */
import { createMergeableStore, type MergeableContent } from 'tinybase';
import { imageStore } from '@/lib/imageStore';
import { parseSyncKey } from '@/lib/syncKey';
import { dropPristineSeed } from './firstRun';
import { deviceStore, localStore, setSyncStatus } from './local';
import { repairTree, treeNeedsRepair } from './model';
import { backupProfile, replaceOpenProfile } from './profileActions';
import { currentProfileId, currentProfileName, PROFILES } from './profiles';
import { store } from './store';
import { checkServer, connect, SyncError, type SyncAccount } from './syncClient';
import { clearProfileSync, profileSync, profileWithKey, saveProfileSync, type ProfileSyncSettings } from './syncSettings';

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

// ---------- the account (one per window: the open profile's, opened when first needed) ----------

let options: { fetch?: typeof fetch } = {};
/** Checks only: another fetch (e.g. one that counts calls). */
export function setSyncFetch(f: typeof fetch | undefined) {
  options = { fetch: f };
}

let account: { config: string; promise: Promise<SyncAccount> } | null = null;
const configKey = (c: { server: string; key: string }) => `${c.server}\n${c.key}`;

/** The account of the open profile's sync key, connected once and kept; rejects with a SyncError. */
function openAccount(): Promise<SyncAccount> {
  const c = profileSync();
  if (!c) return Promise.reject(new SyncError('invalid-key', 'Sync is off for this profile. Turn it on in Settings → Sync.'));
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

// ---------- turning it on ----------

/**
 * What turning sync on did: done, what's wrong, or – a key from another device while this profile has pages of its
 * own – the question to ask: `replace()` (a backup first, then the synced profile in place of this one's pages;
 * null when done, else what's wrong) or `cancel()` (nothing changed).
 */
export type TurnOn =
  | { done: true }
  | { error: string }
  | { askReplace: true; replace: () => Promise<string | null>; cancel: () => void };

/**
 * Whether the open profile holds pages of its own: anything beyond its untouched first content (the welcome space,
 * or the empty space a new profile starts with – `pristine`, src/data/firstRun.ts).
 */
const hasOwnPages = () => localStore.getValue('pristine') !== true && store.getRowCount('pages') > 0;

/**
 * Turns sync on for the open profile. With `create`, a new sync key gets its account on `server` and this profile
 * goes up to it. Without, the key must be known there already (entered from another device): its profile (the
 * first in the server's order – a key's account holds one) comes here in place of this one's pages – silently when
 * this profile is untouched, else only after the question (see TurnOn). An account that is still empty gets this
 * profile, like a new key. One sync key belongs to one profile: a key another profile here has is refused.
 */
export async function turnOnSync(server: string, words: string, create: boolean): Promise<TurnOn> {
  const parsed = parseSyncKey(words);
  if ('error' in parsed) return { error: parsed.error };
  let a: SyncAccount;
  try {
    a = await connect(server, parsed.words, { create, ...options });
  } catch (e) {
    if (e instanceof SyncError && e.kind === 'unknown-key') {
      return { error: 'This sync key isn’t known on this server. Check the words – or the server, if you use your own.' };
    }
    return { error: messageOf(e) };
  }
  const taken = profileWithKey(a.server, parsed.words);
  if (taken !== null) {
    a.close();
    return { error: `This sync key already belongs to the profile “${taken}” on this device. One sync key is for one profile.` };
  }
  try {
    const remote = create ? null : (await a.listProfiles())[0];
    if (!remote) {
      // A new key (or an empty account): this profile goes up.
      const made = await a.createRemoteProfile(currentProfileName());
      keepAccount(a, { server: a.server, key: parsed.words, syncId: made.id });
      return { done: true };
    }
    const settings = { server: a.server, key: parsed.words, syncId: remote.id };
    if (!hasOwnPages()) {
      const p = await replaceWithSynced(a, settings, false);
      return p ? { error: p } : { done: true };
    }
    return {
      askReplace: true,
      replace: () => replaceWithSynced(a, settings, true),
      cancel: () => a.close(),
    };
  } catch (e) {
    a.close();
    return { error: messageOf(e) };
  }
}

/** Keeps `a` as the open profile's account and saves its sync settings: the live sync starts (startSync). */
function keepAccount(a: SyncAccount, settings: ProfileSyncSettings) {
  closeAccount();
  saveProfileSync(currentProfileId(), settings);
  account = { config: configKey(settings), promise: Promise.resolve(a) };
}

/** While the open profile's pages are being replaced, nothing of it may sync up (see replaceWithSynced). */
let replacing = false;

/**
 * The synced profile `settings.syncId` of account `a` in place of the open profile's pages: a backup of them first
 * (`backupFirst`; nothing happens if it can't be saved), then the synced profile is fetched, written into this
 * profile's storage instead of its notes, its sync settings saved, and the window loads again – syncing from then
 * on. Null when done, else what's wrong (then nothing changed).
 */
async function replaceWithSynced(a: SyncAccount, settings: ProfileSyncSettings, backupFirst: boolean): Promise<string | null> {
  let content: MergeableContent;
  try {
    if (backupFirst) {
      const saved = await backupProfile(currentProfileId());
      if (!saved.ok) {
        a.close();
        return `${saved.error} Nothing was replaced.`;
      }
    }
    content = await fetchProfile(a, settings.syncId);
  } catch (e) {
    a.close();
    return messageOf(e);
  }
  a.close();
  // From here on the old pages must not go up: the live sync stays off until the window has loaded the new ones.
  replacing = true;
  try {
    await replaceOpenProfile(content, () => saveProfileSync(currentProfileId(), settings));
  } catch {
    return 'The synced profile couldn’t be saved on this device, so nothing was replaced.';
  }
  return null;
}

/** The whole of the server's profile `id`: synced into a scratch store until its first pull is merged. */
function fetchProfile(a: SyncAccount, id: string): Promise<MergeableContent> {
  const notes = createMergeableStore();
  return new Promise((resolve, reject) => {
    const sync = a.syncProfile(id, notes, {
      onMerged: (first) => {
        if (!first) return;
        sync.stop();
        resolve(notes.getMergeableContent());
      },
      onStatus: (status, detail, kind) => {
        if (status !== 'offline' && status !== 'refused' && status !== 'error') return;
        sync.stop();
        reject(new SyncError((kind || 'server') as never, detail));
      },
    });
  });
}

/** Sync off for the open profile: it stays here as it is; the server keeps its copy for other devices. */
export function turnOffSync() {
  closeAccount();
  clearProfileSync(currentProfileId());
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

// ---------- the live sync of the profile open in this window ----------

export type StartSyncOptions = {
  /** Waits before connecting again after a failure (doubling). */
  minRetryMs?: number;
  maxRetryMs?: number;
  /** Passed on to the profile sync (checks). */
  debounceMs?: number;
};

/**
 * Keeps the open profile in sync while it has a sync key – starting, stopping or switching as its settings change.
 * Status (src/data/local.ts): connecting → syncing → synced; offline when the server can't be reached; refused when
 * it doesn't know the key; error (with the kind, e.g. full) for anything else; off when the profile doesn't sync.
 * Returns the stop function.
 */
export function startSync(o: StartSyncOptions = {}): () => void {
  replacing = false;
  let running: { want: string; stop: () => void } | null = null;
  const want = () => {
    const c = profileSync();
    return c && !replacing ? `${configKey(c)}\n${c.syncId}` : '';
  };
  const update = () => {
    const w = want();
    if (w === (running?.want ?? '')) return;
    running?.stop();
    running = w ? { want: w, stop: syncOpenProfile(profileSync()!.syncId, o) } : null;
    if (!w) setSyncStatus('off');
  };
  const listener = deviceStore.addRowListener(PROFILES, currentProfileId(), update);
  update();
  return () => {
    deviceStore.delListener(listener);
    running?.stop();
    running = null;
    setSyncStatus('off');
  };
}

/** Syncs the open profile (`store`) as `syncId` until the returned stop function is called. */
function syncOpenProfile(syncId: string, o: StartSyncOptions): () => void {
  const minRetry = o.minRetryMs ?? 1000;
  const maxRetry = o.maxRetryMs ?? 30_000;
  let stopped = false;
  let stopSync: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = minRetry;
  const repair = liveRepair();
  setSyncStatus('connecting');

  async function begin() {
    try {
      const a = await openAccount();
      if (stopped) return;
      const sync = a.syncProfile(syncId, store, {
        debounceMs: o.debounceMs,
        images: imageStore ? { local: imageStore } : null,
        onStatus: (status, detail, kind) => {
          if (stopped) return;
          setSyncStatus(status, detail, kind);
        },
        onMerged: (first) => {
          if (stopped) return;
          if (!first) return repair.schedule();
          // Other devices' changes are merged in now: fix what the merge broke (e.g. a sub-page left without owner),
          // and an untouched welcome space makes way for the account's notes (src/data/firstRun.ts).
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
    stopSync?.();
  };
}
