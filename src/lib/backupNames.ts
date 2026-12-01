/** Auto-backup file prefixes, current first. Files from when the app was called Simple Notes are still pruned. */
export const AUTO_BACKUP_PREFIXES = ['blau-notes-auto-', 'simple-notes-auto-'];
export const isAutoBackupName = (name: string) => AUTO_BACKUP_PREFIXES.some((p) => name.startsWith(p));
