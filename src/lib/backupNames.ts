/** Auto-backup file prefixes, current first. Files from when the app was called Simple Notes are still pruned. */
export const AUTO_BACKUP_PREFIXES = ['blau-notes-auto-', 'simple-notes-auto-'];
/** Automatic backups are `.zip` now; older ones are `.json`. Both count (and are pruned) together. */
const AUTO_BACKUP_EXT = /\.(zip|json)$/;

export const isAutoBackupName = (name: string) => AUTO_BACKUP_EXT.test(name) && AUTO_BACKUP_PREFIXES.some((p) => name.startsWith(p));

/** "blau-notes-auto-2026-12-03-101500.zip" → "2026-12-03-101500" (sorts by time, whatever the prefix/extension). */
const stamp = (name: string) => name.slice(AUTO_BACKUP_PREFIXES.find((p) => name.startsWith(p))!.length).replace(AUTO_BACKUP_EXT, '');

/** Of the given file names, the automatic backups to delete so only the newest `keep` remain. Other files are never listed. */
export function autoBackupsToPrune(names: string[], keep: number): string[] {
  return names
    .filter(isAutoBackupName)
    .sort((a, b) => stamp(b).localeCompare(stamp(a)) || b.localeCompare(a))
    .slice(Math.max(0, keep));
}
