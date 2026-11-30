// Web / desktop: persist the store into IndexedDB.
import { createIndexedDbPersister } from 'tinybase/persisters/persister-indexed-db';
import { store } from './store';

export async function startPersistence() {
  const persister = createIndexedDbPersister(store, 'notes-app');
  await persister.startAutoPersisting();
  return persister;
}
