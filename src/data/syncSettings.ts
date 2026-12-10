/**
 * What this device knows about sync – kept in `deviceStore` (src/data/local.ts), never synced. Sync belongs to a
 * profile: one sync key = one profile. Each profile's row (src/data/profiles.ts) holds its own
 *
 * - `syncServer` (as normalizeServer() gives it) and `syncKey` (the 24 words, tidy) – both set = this profile syncs;
 * - `syncId` – the id of its copy on the server (32 hex). The protocol could hold several per key; a key's account
 *   holds one profile, and a key entered on another device takes the first in the server's order.
 *
 * Two windows with different profiles sync independently: Work can stay off while Private syncs.
 *
 * Pure bookkeeping over the device store, plus the plain-language bits the screens show (usage, states). The
 * talking to the server is src/data/sync.ts.
 */
import { OFFICIAL_SYNC_SERVER } from '@/config';
import { deviceStore } from './local';
import { currentProfileId, hasProfile, listProfiles, PROFILES } from './profiles';
import { normalizeServer } from './syncClient';

export type ProfileSyncSettings = { server: string; key: string; syncId: string };

/** Profile `id`'s sync (the open one's if not given), or null when it doesn't sync. */
export function profileSync(id = currentProfileId()): ProfileSyncSettings | null {
  if (!hasProfile(id)) return null;
  const cell = (c: string) => String(deviceStore.getCell(PROFILES, id, c) ?? '');
  const [server, key, syncId] = [cell('syncServer'), cell('syncKey'), cell('syncId')];
  return server && key && syncId ? { server, key, syncId } : null;
}

/** Profile `id` syncs from now on: with the key `key` on `server`, as the server's profile `syncId`. */
export function saveProfileSync(id: string, s: ProfileSyncSettings) {
  if (!hasProfile(id)) return;
  deviceStore.setPartialRow(PROFILES, id, { syncServer: s.server, syncKey: s.key, syncId: s.syncId });
}

/**
 * Sync off for profile `id`: its key, server and server id are forgotten (its notes stay). Also the cells of the
 * per-notebook sync built before profiles, so nothing of it is left.
 */
export function clearProfileSync(id: string) {
  if (!hasProfile(id)) return;
  deviceStore.transaction(() => {
    for (const cell of ['syncServer', 'syncKey', 'syncId', 'sync', 'syncName', 'syncRename']) deviceStore.delCell(PROFILES, id, cell);
  });
}

/** The name of another profile of this device that syncs with the same key on the same server (one key = one profile). */
export function profileWithKey(server: string, key: string, exceptId = currentProfileId()): string | null {
  const other = listProfiles().find((p) => {
    const s = p.id !== exceptId && profileSync(p.id);
    return !!s && s.server === server && s.key === key;
  });
  return other?.name ?? null;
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

/** The open profile's sync state as Settings and the sidebar show it. off: this profile doesn't sync. */
export type SyncState = 'off' | 'syncing' | 'synced' | 'offline' | 'full' | 'error';

/** The open profile's state, from whether it syncs and the status of its sync (src/data/local.ts). */
export function syncState(syncs: boolean, status: string, kind = ''): SyncState {
  if (!syncs) return 'off';
  if (kind === 'full' || kind === 'too-big') return 'full';
  switch (status) {
    case 'synced':
      return 'synced';
    case 'offline':
      return 'offline';
    case 'refused':
    case 'error':
      return 'error';
    default:
      return 'syncing'; // connecting, syncing, or not started yet
  }
}

export const SYNC_STATE_LABEL: Record<SyncState, string> = {
  off: 'Sync is off',
  syncing: 'Syncing…',
  synced: 'Synced',
  offline: 'Offline – syncs when back online',
  full: 'Sync storage is full',
  error: 'Not syncing',
};
