/**
 * What Settings → Profile does with profiles (src/ui/ProfileSection.tsx): open one in its own window, add one, delete
 * this one (after a backup of it), and the backup itself. The list is src/data/profiles.ts; how a window loads a
 * profile and how windows open and close is the app's business (src/lib/profileWindows.ts, app/_layout.tsx), handed
 * over with setProfileApp().
 */
import type { MergeableContent } from 'tinybase';
import * as io from '@/lib/backupIO';
import { zipBackup } from '@/lib/backupZip';
import type { SpaceColor } from '@/ui/spaceColors';
import { backupFileName, createBackup, pickTables } from './backup';
import {
  addProfile, currentProfileId, hasProfile, listProfiles, profileName, profileStorage, rememberUsed, removeProfile,
  type ProfileTables,
} from './profiles';
import { store } from './store';

export type ProfileApp = {
  /** Saves what is pending and loads the app again with profile `id` in this window, at `path` ('/' if not given). */
  open: (id: string, path?: string) => Promise<void>;
  /** Stops saving the open profile (its data is about to be deleted or replaced); nothing pending is written any more. */
  leave: () => void;
  /** Writes the device store (the list of profiles) now. */
  saveDevice: () => Promise<void>;
  /** Desktop app: shows profile `id` in its own window – brings that window to the front, or opens a new one. */
  openWindow: (id: string) => Promise<void>;
  /** Desktop app: closes this window if another one stays open; false when it is the only one (then it stays). */
  closeWindow: () => Promise<boolean>;
};

let app: ProfileApp = {
  open: async () => {},
  leave: () => {},
  saveDevice: async () => {},
  openWindow: async () => {},
  closeWindow: async () => false,
};
export function setProfileApp(a: Partial<ProfileApp>) {
  app = { ...app, ...a };
}

/** "Open": profile `id` in its own window (or that window brought to the front). */
export async function openProfile(id: string): Promise<void> {
  if (!hasProfile(id)) return;
  await app.openWindow(id);
}

/** "Add profile…": null when it was made (and is opening in a new window), else what's wrong with the name. */
export async function createProfile(name: string, color?: SpaceColor): Promise<string | null> {
  const res = addProfile(name, color);
  if ('error' in res) return res.error;
  await app.saveDevice(); // the new window reads the list from storage
  await app.openWindow(res.id);
  return null;
}

/** A profile's notes: the open one from memory, another one from its storage (null when it can't be read). */
async function tablesOf(id: string): Promise<ProfileTables | null> {
  if (id === currentProfileId()) return store.getTables() as ProfileTables;
  return profileStorage().read(id).catch(() => null);
}

/** How many pages a profile holds, for the question before deleting it (null when it can't be read). */
export async function profilePageCount(id: string): Promise<number | null> {
  const tables = await tablesOf(id);
  return tables ? Object.keys(tables.pages ?? {}).length : null;
}

/** Plain-language question before deleting a profile. */
export function deleteQuestion(name: string, pages: number | null): string {
  const what = pages === null ? '' : pages === 1 ? ' and its 1 page' : ` and all its ${pages} pages`;
  return `“${name}”${what} will be deleted from this device. A backup of it is saved first, so you can import it again later.`;
}

/**
 * Saves a backup of profile `id` the way "Back up now" does – into the backup folder, named
 * `notit-<profile>-auto-<date>-<time>.zip` – and, when there is no folder, as a download (desktop: a file you pick).
 * Returns where it went, or what's wrong.
 */
export async function backupProfile(id: string): Promise<{ ok: true; location: string } | { ok: false; error: string }> {
  const name = profileName(id);
  const tables = await tablesOf(id);
  if (!tables) return { ok: false, error: `“${name}” couldn’t be read.` };
  try {
    const backup = await createBackup(pickTables(tables));
    const saved = await io.saveSafetyBackup(zipBackup(JSON.stringify(backup)), backupFileName('auto', new Date(), name));
    if (saved.ok) return { ok: true, location: saved.location };
  } catch {
    // said below
  }
  return { ok: false, error: `The backup of “${name}” couldn’t be saved.` };
}

/**
 * "Delete this profile…" (desktop app): a backup of it is saved first – if that fails, nothing is deleted. Never the
 * last profile. Then it goes off the list, its window stops saving and its databases are removed; the window closes
 * when another one stays open, else it opens another profile.
 *
 * Only this device's copy goes: a synced profile stays on the server (its sync key opens it again elsewhere).
 */
export async function deleteProfile(id = currentProfileId()): Promise<{ ok: true; backup: string } | { ok: false; error: string }> {
  if (!hasProfile(id)) return { ok: false, error: 'That profile is already gone.' };
  if (listProfiles().length < 2) return { ok: false, error: 'The last profile can’t be deleted.' };
  const saved = await backupProfile(id);
  if (!saved.ok) return { ok: false, error: `${saved.error} Nothing was deleted.` };

  const open = id === currentProfileId();
  removeProfile(id);
  await app.saveDevice();
  if (open) app.leave();
  await profileStorage().remove(id);
  if (open) {
    const next = listProfiles()[0].id;
    if (!(await app.closeWindow())) {
      rememberUsed(next);
      await app.open(next);
    }
  }
  return { ok: true, backup: saved.location };
}

/**
 * The open profile's notes replaced by `content` (the synced profile, src/data/sync.ts): this window stops saving
 * them, `content` is written into the profile's storage in their place, `then` runs (saving its sync settings) and the
 * window loads the profile again, at Settings. If writing fails, the window loads the profile as it was saved, and
 * this rejects.
 */
export async function replaceOpenProfile(content: MergeableContent, then: () => void): Promise<void> {
  const id = currentProfileId();
  app.leave();
  try {
    await profileStorage().write(id, content);
  } catch (e) {
    await app.open(id, '/settings');
    throw e;
  }
  then();
  await app.saveDevice();
  await app.open(id, '/settings');
}
