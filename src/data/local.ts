/**
 * Device-local state that must NEVER sync, in two plain Stores:
 *
 * - `localStore` – this profile on this device: first-run bookkeeping, the version that last ran
 *   (pre-update backup). One per profile (src/data/profiles.ts), persisted next to the profile's notes.
 * - `deviceStore` – this device, whichever profile is open: the list of profiles (src/data/profiles.ts) with each
 *   one's colour, sync key and server (src/data/syncSettings.ts) and window, the one used last, the sidebar width and
 *   the backup settings (on/off, folder, when the last one was made).
 */
import { createMergeableStore, createStore } from 'tinybase';

export const localStore = createStore();
export const LOCAL = 'local'; // Provider id for hooks: useValue('pristine', LOCAL)

// Mergeable, so windows and tabs writing it at the same time merge (each cell by its stamp) instead of the last
// save replacing what another window added – e.g. a profile made there a moment ago.
export const deviceStore = createMergeableStore();
export const DEVICE = 'device'; // Provider id for hooks: useValue('sidebarWidth', DEVICE)

/** In-memory, per-session sync status (not persisted). */
export const statusStore = createStore();
export const STATUS = 'status';

/**
 * off: not configured · connecting: opening the socket · syncing: connected, exchanging changes ·
 * synced: connected and up to date · offline: server unreachable or connection lost (retrying) ·
 * refused: the server doesn't know the sync key · error: anything else (full, deleted, invalid settings).
 */
export type SyncStatus = 'off' | 'connecting' | 'syncing' | 'synced' | 'offline' | 'refused' | 'error';

/** `kind`: the SyncErrorKind of a failure (e.g. 'full'), '' otherwise. */
export function setSyncStatus(status: SyncStatus, detail = '', kind = '') {
  statusStore.setValues({ status, detail, kind, at: Date.now() });
}
setSyncStatus('off');
