/**
 * Profiles, like Chrome profiles: a profile is a whole set of spaces – one notes store (src/data/store.ts) with its own
 * storage inside the app, its own sync key (src/data/syncSettings.ts) and, in the desktop app, its own window. A
 * window (or tab) shows exactly one profile. Phones and the web app have one; the desktop app can have several
 * (Settings → Profile: Open, Add, Delete).
 *
 * The list of profiles is device-local (a table of `deviceStore`, src/data/local.ts, saved in its own small database):
 * { name, color, createdAt, order }, plus the sync cells (syncSettings.ts) and the window it is open in (desktop).
 * Nothing here syncs.
 *
 * The first profile, "My notes" (id `main`), is the storage the app always had – IndexedDB `notit` / `notit-local`
 * on web and desktop, SQLite `notit.db` on phones – so nothing moves. Every other profile gets its own databases
 * named after its id (`notit-nb-<id>`, storageNames()). Image files stay in one shared store for all profiles:
 * they are named by their content (src/data/imageRefs.ts), so sharing them can't mix anything up.
 *
 * Profiles were called notebooks while they were being built: the storage names below kept that name (`notebooks`,
 * `notit-notebooks`, `notit-nb-…`, `lastNotebook`), so what was saved then still opens.
 */
import type { MergeableContent, Store } from 'tinybase';
import { newId } from '@/lib/id';
import { SPACE_COLOR_IDS, type SpaceColor } from '@/ui/spaceColors';
import { deviceStore } from './local';

/** The device store's table of profiles (named when profiles were called notebooks; kept for the saved data). */
export const PROFILES = 'notebooks';
export const FIRST_PROFILE_ID = 'main';
const FIRST_PROFILE_NAME = 'My notes';
/** Longest profile name (it has to fit a window title and a file name). */
const MAX_NAME_LENGTH = 60;
/** IndexedDB database of the device store (the list of profiles and this device's settings; the old name is kept). */
export const DEVICE_DB = 'notit-notebooks';
/** The device value naming the profile used last (the old name is kept). */
const LAST_PROFILE = 'lastNotebook';

export type Profile = { id: string; name: string; color: SpaceColor; createdAt: number; order: number };

/** Where a profile's data lives. */
export type StorageNames = {
  /** IndexedDB database of the notes (web and desktop). */
  notes: string;
  /** IndexedDB database of the profile's device-local values (localStore). */
  local: string;
  /** localStorage key prefix of the unsaved-edits journals (src/data/persist.web.ts). */
  journalPrefix: string;
  /** Key of the copy kept before an update (IndexedDB `notit-handles`). */
  preUpdateKey: string;
  /** SQLite file on phones. */
  sqliteFile: string;
};

export function storageNames(id: string): StorageNames {
  if (id === FIRST_PROFILE_ID) {
    return { notes: 'notit', local: 'notit-local', journalPrefix: 'notit-unsaved:', preUpdateKey: 'preUpdateCopy', sqliteFile: 'notit.db' };
  }
  const base = `notit-nb-${id}`;
  return {
    notes: base,
    local: `${base}-local`,
    journalPrefix: `${base}-unsaved:`,
    preUpdateKey: `preUpdateCopy:${id}`,
    sqliteFile: `${base}.db`,
  };
}

// ---------- the profile this window shows ----------

let current = FIRST_PROFILE_ID;
export const currentProfileId = () => current;
export function setCurrentProfile(id: string) {
  current = id;
}

// ---------- the list ----------

/** The first start: the existing notes become "My notes". Later: nothing to do. */
export function ensureRegistry(now = Date.now()) {
  if (deviceStore.getRowCount(PROFILES) > 0) return;
  deviceStore.setRow(PROFILES, FIRST_PROFILE_ID, { name: FIRST_PROFILE_NAME, color: SPACE_COLOR_IDS[0], createdAt: now, order: 0 });
}

const isColor = (c: unknown): c is SpaceColor => SPACE_COLOR_IDS.includes(c as SpaceColor);

function rowOf(id: string): Profile {
  const r = deviceStore.getRow(PROFILES, id);
  const order = Number(r.order ?? 0);
  return {
    id,
    name: String(r.name ?? '') || 'Profile',
    // Profiles made before colours had none: one by their place in the list.
    color: isColor(r.color) ? r.color : SPACE_COLOR_IDS[Math.abs(Math.trunc(order)) % SPACE_COLOR_IDS.length],
    createdAt: Number(r.createdAt ?? 0),
    order,
  };
}

/** The profiles of this device, in their order. */
export function listProfiles(): Profile[] {
  return deviceStore
    .getRowIds(PROFILES)
    .map(rowOf)
    .sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

export const hasProfile = (id: string | null | undefined) => !!id && deviceStore.hasRow(PROFILES, id);
export const profileName = (id: string) => (hasProfile(id) ? rowOf(id).name : '');
export const currentProfileName = () => profileName(current) || FIRST_PROFILE_NAME;
export const profileColor = (id: string): SpaceColor => rowOf(id).color;

/** A name tidied: trimmed, inner spaces collapsed. */
const tidyName = (input: string) => input.trim().replace(/\s+/g, ' ');
/** Two profile names are the same when they match tidied and in any case ("my  NOTES" = "My notes"). */
const nameKey = (input: string) => tidyName(input).toLowerCase();

/** A typed name, trimmed and checked: the name, or what's wrong in plain words. Unique on this device. */
export function checkName(input: string, exceptId = ''): { name: string } | { error: string } {
  const name = tidyName(input);
  if (!name) return { error: 'Give the profile a name.' };
  if ([...name].length > MAX_NAME_LENGTH) return { error: `That name is too long – at most ${MAX_NAME_LENGTH} characters.` };
  const taken = listProfiles().find((p) => p.id !== exceptId && nameKey(p.name) === nameKey(name));
  if (taken) return { error: `There’s already a profile called “${taken.name}”.` };
  return { name };
}

/** The colour a new profile gets unless one is picked: the first no profile has yet (cycling once all are taken). */
export function nextProfileColor(): SpaceColor {
  const used = listProfiles().map((p) => p.color);
  return SPACE_COLOR_IDS.find((c) => !used.includes(c)) ?? SPACE_COLOR_IDS[used.length % SPACE_COLOR_IDS.length];
}

/** Adds a profile at the end of the list. Its storage is created when it is first opened. */
export function addProfile(input: string, color: SpaceColor = nextProfileColor(), now = Date.now()): { id: string } | { error: string } {
  const checked = checkName(input);
  if ('error' in checked) return checked;
  const id = newId();
  const order = Math.max(0, ...listProfiles().map((p) => p.order)) + 1;
  deviceStore.setRow(PROFILES, id, { name: checked.name, color, createdAt: now, order });
  return { id };
}

/** Renames a profile: null when done, else what's wrong. */
export function renameProfile(id: string, input: string): string | null {
  if (!hasProfile(id)) return 'That profile is gone.';
  const checked = checkName(input, id);
  if ('error' in checked) return checked.error;
  deviceStore.setCell(PROFILES, id, 'name', checked.name);
  return null;
}

export function setProfileColor(id: string, color: SpaceColor) {
  if (hasProfile(id) && isColor(color)) deviceStore.setCell(PROFILES, id, 'color', color);
}

/** Takes a profile off the list (never the last one). Its data is removed separately (src/data/profileActions.ts). */
export function removeProfile(id: string): boolean {
  if (!hasProfile(id) || deviceStore.getRowCount(PROFILES) < 2) return false;
  deviceStore.delRow(PROFILES, id);
  if (deviceStore.getValue(LAST_PROFILE) === id) deviceStore.setValue(LAST_PROFILE, listProfiles()[0].id);
  return true;
}

/**
 * Which profile a window opens: the first of `wanted` that still exists (the one asked for in the address, the
 * one this window showed before a reload, the one used last on this device), else the first in the list.
 */
export function chooseProfile(wanted: (string | null | undefined)[]): string {
  ensureRegistry();
  return wanted.find((id) => hasProfile(id)) ?? listProfiles()[0].id;
}

/** Remembers the profile used last on this device (the next start opens it). */
export function rememberUsed(id: string) {
  if (hasProfile(id) && deviceStore.getValue(LAST_PROFILE) !== id) deviceStore.setValue(LAST_PROFILE, id);
}
export const lastUsedProfile = () => String(deviceStore.getValue(LAST_PROFILE) ?? '') || null;

// ---------- desktop app: the window a profile is open in ----------

/** Records that profile `id` is open in the window labelled `label` (desktop app; kept until that window closes). */
export function setProfileWindow(id: string, label: string) {
  if (hasProfile(id)) deviceStore.setCell(PROFILES, id, 'window', label);
}
/** The window closed: profile `id` isn't open any more (unless another window took it meanwhile). */
export function clearProfileWindow(id: string, label: string) {
  if (deviceStore.getCell(PROFILES, id, 'window') === label) deviceStore.delCell(PROFILES, id, 'window');
}
/** The label of the window profile `id` was last open in ('' if none); the window may be gone since. */
export const profileWindow = (id: string) => String(deviceStore.getCell(PROFILES, id, 'window') ?? '');

/**
 * At the app's start: the profiles that were open in a window when the app last quit, the one used last first. Their
 * window records are cleared – each window records itself again when it opens.
 */
export function takeOpenAtQuit(): string[] {
  const open = listProfiles().filter((p) => profileWindow(p.id)).map((p) => p.id);
  const last = lastUsedProfile();
  deviceStore.transaction(() => open.forEach((id) => deviceStore.delCell(PROFILES, id, 'window')));
  return last && open.includes(last) ? [last, ...open.filter((id) => id !== last)] : open;
}

/** A profile's name as part of a file name: letters and digits, the rest a dash ("My notes" → "My-notes"). */
export function fileLabel(name: string): string {
  const label = [...name.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '')].slice(0, 40).join('');
  return label.replace(/-+$/, '') || 'profile';
}

// ---------- settings that belong to the device, not to a profile ----------

/** Values that were kept with the notes of "My notes" before there were profiles and now belong to the device. */
const DEVICE_KEYS = ['sidebarWidth', 'autoBackup', 'backupDir', 'backupDirLabel', 'lastAutoDay', 'lastBackupAt', 'lastBackupLocation', 'backupDue'] as const;

/**
 * Once, when "My notes" is opened the first time with profiles: its device values (sidebar width, backup settings)
 * become the device's, so nothing is lost. Values the device already has win.
 */
export function adoptDeviceValues(local: Store) {
  if (deviceStore.getValue('adoptedDeviceValues')) return;
  deviceStore.transaction(() => {
    for (const key of DEVICE_KEYS) {
      const v = local.getValue(key);
      if (v !== undefined && deviceStore.getValue(key) === undefined) deviceStore.setValue(key, v);
    }
    deviceStore.setValue('adoptedDeviceValues', true);
  });
}

// ---------- reading, writing and removing profiles' data ----------

type Rows = Record<string, Record<string, string | number | boolean>>;
export type ProfileTables = Record<string, Rows>;

/** Platform storage (src/data/persist*.ts), handed over at start-up. */
export type ProfileStorage = {
  /** A profile's saved notes (not the one open here); null if they can't be read. */
  read: (id: string) => Promise<ProfileTables | null>;
  /** Deletes a profile's databases for good. */
  remove: (id: string) => Promise<void>;
  /**
   * Saves `content` as a profile's notes in place of what was saved (and drops its unsaved-edits journals): the
   * synced profile replacing this one's pages (src/data/sync.ts). Never while the profile is being saved.
   */
  write: (id: string, content: MergeableContent) => Promise<void>;
};

let storage: ProfileStorage = {
  read: async () => null,
  write: async () => {
    throw new Error('Profile storage is not ready.');
  },
  remove: async () => {
    throw new Error('Profile storage is not ready.');
  },
};
export function setProfileStorage(s: ProfileStorage) {
  storage = s;
}
export const profileStorage = () => storage;
