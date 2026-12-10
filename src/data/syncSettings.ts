/**
 * What this device knows about sync – kept in `deviceStore` (src/data/local.ts), never synced:
 *
 * - One sync account per device: the values `syncServer` (as normalizeServer() gives it) and `syncKey` (the 24
 *   words, tidy). Both set = sync is on.
 * - Per notebook (the `notebooks` table, src/data/notebooks.ts): `sync` (true = this notebook syncs), `syncId` (its
 *   id on the server, 32 hex; for a notebook that came from sync usually its local id too) and `syncName` (its name
 *   on the server as this device last saw or set it, to notice a rename made elsewhere), and `syncRename` (true = it
 *   was renamed here and the new name still has to reach the server; sent when sync next connects). A notebook
 *   syncs on all devices or none: when it stops syncing it is removed from the server, and every device forgets its
 *   server id. Renaming a synced notebook renames it on all devices.
 *
 * Pure bookkeeping over the device store, plus the plain-language bits the screens show (usage, states). The
 * talking to the server is src/data/sync.ts.
 */
import { OFFICIAL_SYNC_SERVER } from '@/config';
import { newNotebookId } from '@/lib/syncKey';
import { deviceStore } from './local';
import { addNotebook, hasNotebook, listNotebooks, NOTEBOOKS, uniqueNotebookName } from './notebooks';
import { normalizeServer } from './syncClient';

export type DeviceSync = { server: string; key: string };

/** This device's sync account, or null when sync is off. */
export function deviceSync(): DeviceSync | null {
  const server = String(deviceStore.getValue('syncServer') ?? '');
  const key = String(deviceStore.getValue('syncKey') ?? '');
  return server && key ? { server, key } : null;
}

export function saveDeviceSync(server: string, key: string) {
  deviceStore.transaction(() => {
    deviceStore.setValue('syncServer', server);
    deviceStore.setValue('syncKey', key);
  });
}

/**
 * Sync off on this device: the account is forgotten and every notebook is local only again (their notes stay). A
 * key entered later may be another account, so the server ids are forgotten too.
 */
export function clearDeviceSync() {
  deviceStore.transaction(() => {
    deviceStore.delValue('syncServer');
    deviceStore.delValue('syncKey');
    for (const id of deviceStore.getRowIds(NOTEBOOKS)) {
      for (const cell of ['sync', 'syncId', 'syncName', 'syncRename']) deviceStore.delCell(NOTEBOOKS, id, cell);
    }
  });
}

/** The server id of a notebook that syncs; '' when it is local only (or sync is off on this device). */
export function notebookSyncId(id: string): string {
  if (!deviceSync() || !hasNotebook(id) || deviceStore.getCell(NOTEBOOKS, id, 'sync') !== true) return '';
  return String(deviceStore.getCell(NOTEBOOKS, id, 'syncId') ?? '');
}
export const isNotebookSynced = (id: string) => !!notebookSyncId(id);

/**
 * The server id to use when a notebook starts syncing: the one it has while it syncs, else a new one – a notebook
 * that stopped syncing was removed from the server, so it goes up again as a new server notebook (its old id may
 * still be another device's local id).
 */
export function serverIdFor(id: string): string {
  return String(deviceStore.getCell(NOTEBOOKS, id, 'syncId') ?? '') || newNotebookId();
}

/** Records that notebook `id` syncs as `syncId`, named `remoteName` on the server. */
export function markSynced(id: string, syncId: string, remoteName: string) {
  if (!hasNotebook(id)) return;
  deviceStore.setPartialRow(NOTEBOOKS, id, { sync: true, syncId, syncName: remoteName });
}

/**
 * Notebook `id` is only on this device from now on (its notes stay): it stopped syncing, which removed it from the
 * server, or another device did that. Its server id is forgotten with it.
 */
export function markLocalOnly(id: string) {
  if (!hasNotebook(id)) return;
  deviceStore.transaction(() => {
    deviceStore.setCell(NOTEBOOKS, id, 'sync', false);
    deviceStore.delCell(NOTEBOOKS, id, 'syncId');
    deviceStore.delCell(NOTEBOOKS, id, 'syncName');
    deviceStore.delCell(NOTEBOOKS, id, 'syncRename');
  });
}

/** Records the name the notebook has on the server now. */
function markRemoteName(id: string, remoteName: string) {
  if (hasNotebook(id)) deviceStore.setCell(NOTEBOOKS, id, 'syncName', remoteName);
}

/** A synced notebook was renamed here: its new name has to reach the server (kept until it has). */
export function markRenamePending(id: string) {
  if (isNotebookSynced(id)) deviceStore.setCell(NOTEBOOKS, id, 'syncRename', true);
}

/** The synced notebooks whose new name hasn't reached the server yet. */
export const pendingRenames = () => listNotebooks().map((nb) => nb.id).filter((id) => isNotebookSynced(id) && deviceStore.getCell(NOTEBOOKS, id, 'syncRename') === true);

/**
 * The server has `name` for notebook `id` now. Still pending if the notebook was renamed again meanwhile (that name
 * goes up next).
 */
export function renameSent(id: string, name: string) {
  if (!hasNotebook(id)) return;
  deviceStore.transaction(() => {
    markRemoteName(id, name);
    if (deviceStore.getCell(NOTEBOOKS, id, 'name') === name) deviceStore.delCell(NOTEBOOKS, id, 'syncRename');
  });
}

type Remote = { id: string; name: string | null };

/** The account's notebooks that aren't on this device (none of this device's notebooks has their id); by name. */
export function notOnDevice(remote: Remote[]): { id: string; name: string }[] {
  const here = new Set(deviceStore.getRowIds(NOTEBOOKS).map((id) => String(deviceStore.getCell(NOTEBOOKS, id, 'syncId') ?? '')));
  return remote
    .filter((r): r is { id: string; name: string } => r.name !== null && !here.has(r.id))
    .map((r) => ({ id: r.id, name: r.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Brings the account's notebook list into this device's: a synced notebook renamed on the server (by another
 * device) takes the new name – unless it was renamed here and that name hasn't gone up yet (it is newer); one
 * deleted from the server is local only from now on (its notes stay here). Returns what changed, for checks.
 */
export function reconcileRemote(remote: Remote[]): { renamed: string[]; gone: string[] } {
  const byId = new Map(remote.map((r) => [r.id, r]));
  const renamed: string[] = [];
  const gone: string[] = [];
  deviceStore.transaction(() => {
    for (const nb of listNotebooks()) {
      const syncId = notebookSyncId(nb.id);
      if (!syncId) continue;
      const r = byId.get(syncId);
      if (!r) {
        markLocalOnly(nb.id);
        gone.push(nb.id);
        continue;
      }
      const seen = String(deviceStore.getCell(NOTEBOOKS, nb.id, 'syncName') ?? '');
      if (r.name === null || r.name === seen || deviceStore.getCell(NOTEBOOKS, nb.id, 'syncRename') === true) continue;
      markRemoteName(nb.id, r.name);
      if (r.name !== nb.name) {
        deviceStore.setCell(NOTEBOOKS, nb.id, 'name', uniqueNotebookName(r.name, nb.id));
        renamed.push(nb.id);
      }
    }
  });
  return { renamed, gone };
}

/**
 * Adds the account's notebook `remote` to this device's list as `localId`, syncing (its notes are written into its
 * storage before, see downloadNotebook in src/data/sync.ts). The local id is the server id unless a notebook here
 * has that one already. A name this device already has gets a number ("Work (2)").
 */
export function addFromSync(remote: { id: string; name: string }, localId = remote.id, now = Date.now()): string {
  const res = addNotebook(uniqueNotebookName(remote.name), now, localId);
  if ('error' in res) throw new Error(res.error);
  markSynced(res.id, remote.id, remote.name);
  return res.id;
}

// ---------- the server choice ----------

export type ServerChoice = 'official' | 'own';

/** The server to use: the official one, or the address typed for "My own server…" (checked). */
export function chosenServer(choice: ServerChoice, typed: string): { url: string } | { error: string } {
  return normalizeServer(choice === 'official' ? OFFICIAL_SYNC_SERVER : typed);
}

/** Whether `server` is the official one. */
export function isOfficialServer(server: string): boolean {
  const n = normalizeServer(OFFICIAL_SYNC_SERVER);
  return 'url' in n && n.url === server;
}

/** The server as Settings names it: "Official Notit server" or its host ("notes.example.com"). */
export function serverLabel(server: string): string {
  return isOfficialServer(server) ? 'Official Notit server' : server.replace(/^https?:\/\//, '');
}

// ---------- what the screens show ----------

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

/** Bytes in plain units: "0 MB", "12 KB", "0.4 MB", "312 MB", "1 GB", "1.5 GB". */
export function formatBytes(n: number): string {
  if (n >= GB) return `${Number((n / GB).toFixed(1))} GB`;
  if (n > 0 && n < 100 * KB) return `${Math.max(1, Math.round(n / KB))} KB`;
  if (n >= 10 * MB || n === 0) return `${Math.round(n / MB)} MB`;
  return `${Number((n / MB).toFixed(1))} MB`;
}

/** "312 MB of 1 GB used". */
export const formatUsage = (used: number, quota: number) => `${formatBytes(used)} of ${formatBytes(quota)} used`;

/** The word to type before everything on the server is deleted. */
export const DELETE_WORD = 'delete';
export const deleteWordTyped = (typed: string) => typed.trim().toLowerCase() === DELETE_WORD;

/**
 * A notebook's sync state as Settings and the switcher show it. off: sync is off on this device · local: this notebook doesn't
 * sync · waiting: it syncs, but isn't open in this window (it syncs whenever it is open) · syncing · synced ·
 * offline · full · error.
 */
export type SyncState = 'off' | 'local' | 'waiting' | 'syncing' | 'synced' | 'offline' | 'full' | 'error';

/** The state of the notebook open here, from the status of its sync (src/data/local.ts) and the kind of failure. */
export function openNotebookState(status: string, kind = ''): SyncState {
  if (kind === 'full' || kind === 'too-big') return 'full';
  switch (status) {
    case 'connecting':
    case 'syncing':
      return 'syncing';
    case 'synced':
      return 'synced';
    case 'offline':
      return 'offline';
    case 'refused':
    case 'error':
      return 'error';
    default:
      return 'local';
  }
}

/** A notebook's state: `id` open here takes its live status; another that syncs is "waiting". */
export function notebookState(id: string, openId: string, status: string, kind = ''): SyncState {
  if (!deviceSync()) return 'off';
  if (!isNotebookSynced(id)) return 'local';
  return id === openId ? openNotebookState(status, kind) : 'waiting';
}

export const SYNC_STATE_LABEL: Record<SyncState, string> = {
  off: 'Sync is off',
  local: 'Only on this device',
  waiting: 'Syncs when open',
  syncing: 'Syncing…',
  synced: 'Synced',
  offline: 'Offline – syncs when back online',
  full: 'Sync storage is full',
  error: 'Not syncing',
};
