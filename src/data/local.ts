/**
 * Device-local state that must NEVER sync: sync credentials, first-run bookkeeping, the sidebar width.
 * Lives in its own plain Store, persisted next to the notes store.
 */
import { createStore } from 'tinybase';

export const localStore = createStore();
export const LOCAL = 'local'; // Provider id for hooks: useValue('syncServer', LOCAL)

/** In-memory, per-session sync status (not persisted). */
export const statusStore = createStore();
export const STATUS = 'status';

/**
 * off: not configured · connecting: opening the socket · syncing: connected, exchanging changes ·
 * synced: connected and up to date · offline: server unreachable or connection lost (retrying) ·
 * refused: bad user name or key · error: invalid settings.
 */
export type SyncStatus = 'off' | 'connecting' | 'syncing' | 'synced' | 'offline' | 'refused' | 'error';

export function setSyncStatus(status: SyncStatus, detail = '') {
  statusStore.setValues({ status, detail, at: Date.now() });
}
setSyncStatus('off');
