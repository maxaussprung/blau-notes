// iOS / Android: backups live in Documents/Backups (visible in the Files app).
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { Backup } from '@/data/backup';
import { autoBackupsToPrune } from './backupNames';

type Rows = Record<string, Record<string, string | number | boolean>>;
type Result = { ok: true; location: string } | { ok: false; reason: string };

const FOLDER_LABEL = 'Files app → Blau Notes → Backups';

function backupDir() {
  const dir = new Directory(Paths.document, 'Backups');
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/** Embed every image file referenced as "doc:images/…" so the backup is self-contained. */
export async function collectImages(blocks: Rows): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const row of Object.values(blocks)) {
    const src = String(row.image ?? '');
    if (!src.startsWith('doc:')) continue;
    const rel = src.slice(4);
    const f = new File(Paths.document, rel);
    if (f.exists) out[rel] = await f.base64();
  }
  return out;
}

/** Restore embedded image files; references stay "doc:images/…". */
export async function prepareImport(b: Backup): Promise<Backup['tables']> {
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

export async function writeToBackupFolder(data: Uint8Array, name: string, keep: number): Promise<Result> {
  const dir = backupDir();
  writeFile(dir, name, data);
  const files = dir.list().filter((e): e is File => e instanceof File);
  const prune = new Set(autoBackupsToPrune(files.map((f) => f.name), keep));
  for (const old of files) if (prune.has(old.name)) old.delete();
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

/** The picked backup file's bytes (.zip, or an older .json); null if cancelled. */
export async function pickFile(): Promise<Uint8Array | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['application/zip', 'public.zip-archive', 'application/json', 'public.json', '*/*'],
    copyToCacheDirectory: true,
  });
  if (res.canceled || !res.assets?.length) return null;
  return new File(res.assets[0].uri).bytes();
}
