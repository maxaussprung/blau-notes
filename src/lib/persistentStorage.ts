/**
 * Web: asks the browser to keep this site's storage (the notes in IndexedDB) when the disk runs low, instead of
 * clearing it like a cache. Chromium decides silently (e.g. installed app, bookmarked, used often), Firefox may
 * ask the user once, Safari answers on its own. Clearing browser data still deletes the notes – that's what the
 * warning in Settings is for. No-op where the API doesn't exist (native app, old browsers). Never throws.
 */
export async function askPersistentStorage(): Promise<boolean> {
  const storage = (globalThis as { navigator?: { storage?: StorageManager } }).navigator?.storage;
  if (!storage?.persist) return false;
  try {
    if (await storage.persisted?.()) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}
