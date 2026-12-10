// Native (iOS / Android): persist the notes store and the device-local stores into SQLite – one file per notebook
// (src/data/notebooks.ts; "My notes" keeps `notit.db`), the device store in `notit.db` next to "My notes".
import * as SQLite from 'expo-sqlite';
import { createMergeableStore, type MergeableContent } from 'tinybase';
import { createExpoSqlitePersister } from 'tinybase/persisters/persister-expo-sqlite';
import { deviceStore, localStore } from './local';
import { currentNotebookId, FIRST_NOTEBOOK_ID, storageNames, type NotebookTables } from './notebooks';
import { store } from './store';

/** SQLite persists every change as it happens; nothing to wait for. */
export async function saveNow(): Promise<void> {}

export async function startDevicePersistence() {
  const db = SQLite.openDatabaseSync(storageNames(FIRST_NOTEBOOK_ID).sqliteFile);
  const persister = createExpoSqlitePersister(deviceStore, db, 'device');
  await persister.startAutoPersisting();
  return { flush: async () => {}, destroy: () => persister.destroy() };
}

export async function readNotebookTables(id: string): Promise<NotebookTables | null> {
  const s = createMergeableStore();
  const persister = createExpoSqlitePersister(s, SQLite.openDatabaseSync(storageNames(id).sqliteFile), 'notes');
  try {
    await persister.load();
    return s.getTables() as NotebookTables;
  } catch {
    return null;
  } finally {
    persister.destroy();
  }
}

export async function writeNotebookContent(id: string, content: MergeableContent): Promise<void> {
  const s = createMergeableStore();
  s.setMergeableContent(content);
  const persister = createExpoSqlitePersister(s, SQLite.openDatabaseSync(storageNames(id).sqliteFile), 'notes');
  try {
    await persister.save();
  } finally {
    persister.destroy();
  }
}

export async function removeNotebookStorage(id: string): Promise<void> {
  if (id === FIRST_NOTEBOOK_ID) {
    // The device store shares this file: empty the notebook's tables only.
    const db = SQLite.openDatabaseSync(storageNames(id).sqliteFile);
    await db.execAsync('DROP TABLE IF EXISTS notes; DROP TABLE IF EXISTS local;');
    return;
  }
  await SQLite.deleteDatabaseAsync(storageNames(id).sqliteFile);
}

export async function startPersistence(notebookId = currentNotebookId()) {
  const db = SQLite.openDatabaseSync(storageNames(notebookId).sqliteFile);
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
