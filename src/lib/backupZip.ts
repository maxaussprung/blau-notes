/**
 * Backup files are zip archives with a single entry, `blau-notes-backup.json`, holding the backup JSON (see
 * src/data/backup.ts). Older backups are plain `.json` files – reading accepts both.
 * Pure JS (fflate), so it works the same on iOS/Android, web and desktop. No other imports: scripts/check-backup-zip.ts
 * runs this file directly in Node.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export const BACKUP_ENTRY_NAME = 'blau-notes-backup.json';

const isZip = (b: Uint8Array) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

/** The backup JSON packed into a zip (one deflated entry). */
export function zipBackup(json: string, name = BACKUP_ENTRY_NAME): Uint8Array {
  return zipSync({ [name]: [strToU8(json), { level: 6 }] });
}

/**
 * The backup JSON text from a picked file: a backup zip, or an older plain `.json` backup.
 * Throws an Error with a plain-language message if it is neither.
 */
export function readBackupFile(bytes: Uint8Array): string {
  if (isZip(bytes)) {
    let entries: Record<string, Uint8Array>;
    try {
      entries = unzipSync(bytes, { filter: (f) => /\.json$/i.test(f.name) && !/(^|\/)(__MACOSX\/|\.)/.test(f.name) });
    } catch {
      throw new Error('This zip file is damaged and can’t be opened.');
    }
    const names = Object.keys(entries);
    const name = names.find((n) => n === BACKUP_ENTRY_NAME) ?? names.find((n) => n.endsWith(`/${BACKUP_ENTRY_NAME}`)) ?? names[0];
    if (!name) throw new Error('This zip file doesn’t contain a Blau Notes backup.');
    return strFromU8(entries[name]).replace(/^﻿/, '');
  }
  const text = strFromU8(bytes).replace(/^﻿/, '');
  if (!text.trimStart().startsWith('{')) {
    throw new Error('This is not a Blau Notes backup. Choose a backup file ending in .zip (or .json for older backups).');
  }
  return text;
}
