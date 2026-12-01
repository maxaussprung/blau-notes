// iOS / Android: backups live in Documents/Backups (visible in the Files app).
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { Backup } from '@/data/backup';
import { isAutoBackupName } from './backupNames';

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

function writeFile(dir: Directory, name: string, json: string) {
  const f = new File(dir, name);
  if (f.exists) f.delete();
  f.create();
  f.writeSync(json);
  return f;
}

export async function exportFile(json: string, name: string): Promise<Result> {
  const f = writeFile(backupDir(), name, json);
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(f.uri, { mimeType: 'application/json', dialogTitle: 'Save backup', UTI: 'public.json' });
  }
  return { ok: true, location: `${FOLDER_LABEL}/${name}` };
}

export async function saveSafetyBackup(json: string, name: string): Promise<Result> {
  writeFile(backupDir(), name, json);
  return { ok: true, location: `${FOLDER_LABEL}/${name}` };
}

export async function writeToBackupFolder(json: string, name: string, keep: number): Promise<Result> {
  const dir = backupDir();
  writeFile(dir, name, json);
  const autos = dir
    .list()
    .filter((e): e is File => e instanceof File && isAutoBackupName(e.name))
    .sort((a, b) => b.name.localeCompare(a.name));
  for (const old of autos.slice(keep)) old.delete();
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

export async function pickFile(): Promise<string | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'public.json', '*/*'], copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.length) return null;
  return new File(res.assets[0].uri).text();
}
