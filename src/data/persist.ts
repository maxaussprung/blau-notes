// Native (iOS / Android): persist the notes store and the device-local store into SQLite.
import * as SQLite from 'expo-sqlite';
import { createExpoSqlitePersister } from 'tinybase/persisters/persister-expo-sqlite';
import { localStore } from './local';
import { store } from './store';

/** SQLite persists every change as it happens; nothing to wait for. */
export async function saveNow(): Promise<void> {}

export async function startPersistence() {
  const db = SQLite.openDatabaseSync('notes.db');
  const persister = createExpoSqlitePersister(store, db, 'notes');
  const localPersister = createExpoSqlitePersister(localStore, db, 'local');
  await persister.startAutoPersisting();
  await localPersister.startAutoPersisting();
  return {
    destroy: () => {
      persister.destroy();
      localPersister.destroy();
    },
  };
}
