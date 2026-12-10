// iOS / Android: backups live in Documents/Backups (visible in the Files app).
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { Backup } from '@/data/backup';
import { imageRef, parseImageRef, referencedImages } from '@/data/imageRefs';
import { base64ToBytes } from './base64';
import { imageFile, imageStore } from './imageStore';
import { sha256Hex } from './sha256';

type Rows = Record<string, Record<string, string | number | boolean>>;
type Result = { ok: true; location: string } | { ok: false; reason: string };

const FOLDER_LABEL = 'Files app → Notit → Backups';

function backupDir() {
  const dir = new Directory(Paths.document, 'Backups');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/**
 * Embeds the image files the notes refer to, so the backup is self-contained: `img:` files (keyed by reference,
 * the original bytes, as on web and desktop) and older "doc:images/…" files (keyed by path). Files not on this
 * device (not synced here yet) can't be included.
 */
export async function collectImages(blocks: Rows): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of referencedImages(blocks)) {
    const f = imageFile(name);
    if (f.exists) out[imageRef(name)] = await f.base64();
  }
  for (const row of Object.values(blocks)) {
    const src = String(row.image ?? '');
    if (!src.startsWith('doc:')) continue;
    const rel = src.slice(4);
    const f = new File(Paths.document, rel);
    if (f.exists) out[rel] = await f.base64();
  }
  return out;
}

/**
 * Restores embedded image files: `img:` files into the image storage (only when their bytes match their name; files
 * already here are kept), older "doc:images/…" files into Documents/images, where their references point.
 */
export async function prepareImport(b: Backup): Promise<Backup['tables']> {
  for (const [key, data] of Object.entries(b.images ?? {})) {
    const ref = parseImageRef(key);
    if (!ref || (await imageStore.has(ref.name))) continue;
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(data);
    } catch {
      continue; // damaged: the block shows "not on this device yet" (sync may still bring it)
    }
    if ((await sha256Hex(bytes)) === ref.hash) await imageStore.write(ref.name, bytes);
  }
  for (const [rel, data] of Object.entries(b.images ?? {})) {
    if (!/^images\/[\w.-]+$/.test(rel)) continue; // never write outside the images folder
    const dir = new Directory(Paths.document, 'images');
    if (!dir.exists) dir.create({ intermediates: true });
    const f = new File(Paths.document, rel);
    if (!f.exists) f.create();
    await f.write(data, { encoding: 'base64' });
  }
  return b.tables;
}

function writeFile(dir: Directory, name: string, data: Uint8Array) {
  const f = new File(dir, name);
  if (f.exists) f.delete();
  f.create();
  f.writeSync(data);
  return f;
}

export async function exportFile(data: Uint8Array, name: string): Promise<Result> {
  const f = writeFile(backupDir(), name, data);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(f.uri, { mimeType: 'application/zip', dialogTitle: 'Save backup', UTI: 'public.zip-archive' });
  }
  return { ok: true, location: `${FOLDER_LABEL}/${name}` };
}

export async function saveSafetyBackup(data: Uint8Array, name: string): Promise<Result> {
  writeFile(backupDir(), name, data);
  return { ok: true, location: `${FOLDER_LABEL}/${name}` };
}

/** Adds the file to the backup folder; nothing else in it is touched (older backups are all kept). */
export async function writeToBackupFolder(data: Uint8Array, name: string): Promise<Result> {
  writeFile(backupDir(), name, data);
  return { ok: true, location: FOLDER_LABEL };
}

export type FolderKind = 'fixed' | 'desktop' | 'browser' | 'none';
export const folderKind: FolderKind = 'fixed';
export async function backupFolderReady() {
  return true;
}
export async function chooseFolder(): Promise<string | null> {
  return FOLDER_LABEL;
}
export async function requestFolderPermission() {
  return true;
}
export function currentFolderLabel() {
  return FOLDER_LABEL;
}

/** Not needed here: the Backups folder is always there, so the copy before an update goes into it. */
export async function keepPreUpdateCopy(_data: Uint8Array, _key?: string): Promise<Result> {
  return { ok: false, reason: 'no app storage for copies on this platform' };
}
export async function readPreUpdateCopy(_key?: string): Promise<Uint8Array | null> {
  return null;
}

/** The picked backup file's bytes (.zip, or an older .json); null if cancelled. */
export async function pickFile(): Promise<Uint8Array | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['application/zip', 'public.zip-archive', 'application/json', 'public.json', '*/*'],
    copyToCacheDirectory: true,
  });
  if (res.canceled || !res.assets?.length) return null;
  return new File(res.assets[0].uri).bytes();
}
