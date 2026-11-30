/**
 * Device-local state that must NEVER sync: sync credentials, first-run bookkeeping.
 * Lives in its own plain Store, persisted next to the notes store.
 */
import { createStore } from 'tinybase';

export const localStore = createStore();
export const LOCAL = 'local'; // Provider id for hooks: useValue('syncServer', LOCAL)

/** In-memory, per-session sync status (not persisted). */
export const statusStore = createStore();
export const STATUS = 'status';

export type SyncStatus = 'off' | 'connecting' | 'synced' | 'offline' | 'refused';

export function setSyncStatus(status: SyncStatus, detail = '') {
  statusStore.setValues({ status, detail, at: Date.now() });
}
setSyncStatus('off');
