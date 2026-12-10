/**
 * First run on a new device: the welcome space, and whether this device's data is still only that.
 *
 * `pristine` (device-local) means "nobody has edited anything on this device yet". It is set when the welcome
 * space is seeded and cleared by the first LOCAL edit – a cell written by this session (told apart from changes
 * merged in from storage, another tab or sync by its HLC stamp, like undo does). Housekeeping writes (tree repair)
 * don't count. Changes merged in by sync must not clear it, or the first sync couldn't tell an untouched welcome
 * space from one the person already wrote in.
 */
import { createSpace, liveSpaceIds, seedIfEmpty, trashSpace } from './model';
import { localStore } from './local';
import { currentNotebookId, currentNotebookName, FIRST_NOTEBOOK_ID } from './notebooks';
import { isHousekeeping, localCells, store } from './store';

/**
 * Seeds a notebook that has no data yet and remembers the seed as untouched: "My notes" gets the welcome space; a
 * notebook made with "New notebook…" one empty space named after it (no welcome tour).
 */
export function seedFirstRun(notebookId = currentNotebookId(), name = currentNotebookName()): string | undefined {
  let seeded: string | undefined;
  if (notebookId === FIRST_NOTEBOOK_ID) seeded = seedIfEmpty();
  else if (store.getRowCount('spaces') === 0) seeded = createSpace(name).spaceId;
  if (seeded) localStore.setValues({ ...localStore.getValues(), pristine: true, seedSpaceId: seeded });
  return seeded;
}

/** Clears `pristine` on the first local edit. Call once the data is loaded; returns the stop function. */
export function watchFirstEdit(): () => void {
  const id = store.addDidFinishTransactionListener(() => {
    if (!localStore.getValue('pristine') || isHousekeeping()) return;
    if (localCells().size) localStore.setValue('pristine', false);
  });
  return () => {
    store.delListener(id);
  };
}

/**
 * After the first successful sync: when this device still holds nothing but its untouched welcome space and the
 * account brought other spaces, the welcome space goes to the Trash so it doesn't pile up on every device. Read at
 * the moment of the drop – an edit made while sync was still connecting keeps it. Trash, not "delete forever":
 * only the person deletes for good. Returns true if it was dropped.
 */
export function dropPristineSeed(): boolean {
  const seedSpaceId = String(localStore.getValue('seedSpaceId') ?? '');
  if (!localStore.getValue('pristine') || !seedSpaceId) return false;
  if (!liveSpaceIds().includes(seedSpaceId)) return false;
  const others = liveSpaceIds().filter((id) => id !== seedSpaceId);
  if (!others.length) return false;
  trashSpace(seedSpaceId);
  localStore.setValues({ ...localStore.getValues(), pristine: false, seedSpaceId: '' });
  return true;
}
