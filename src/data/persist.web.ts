// Web / desktop: persist the notes store and the device-local store into IndexedDB.
import { createIndexedDbPersister } from 'tinybase/persisters/persister-indexed-db';
import { localStore } from './local';
import { store } from './store';

export async function startPersistence() {
  // Database names predate the Blau Notes name; changing them would orphan everyone's notes.
  const persister = createIndexedDbPersister(store, 'notes-app');
  const localPersister = createIndexedDbPersister(localStore, 'notes-app-local');
  await persister.startAutoPersisting();
  await localPersister.startAutoPersisting();
  return {
    destroy: () => {
      persister.destroy();
      localPersister.destroy();
    },
  };
}
