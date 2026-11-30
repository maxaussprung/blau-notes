// Native (iOS / Android): persist the store into SQLite.
import * as SQLite from 'expo-sqlite';
import { createExpoSqlitePersister } from 'tinybase/persisters/persister-expo-sqlite';
import { store } from './store';

export async function startPersistence() {
  const db = SQLite.openDatabaseSync('notes.db');
  const persister = createExpoSqlitePersister(store, db, 'notes');
  await persister.startAutoPersisting();
  return persister;
}
