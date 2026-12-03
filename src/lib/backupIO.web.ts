// Web + desktop (Tauri) backup file handling.
//  - Desktop app: any folder you pick (tauri-plugin-dialog + tauri-plugin-fs).
//  - Chromium browsers: a picked folder via the File System Access API (handle kept in IndexedDB).
//  - Other browsers: no folder access – backups are downloaded instead.
import * as DocumentPicker from 'expo-document-picker';
import type { Backup } from '@/data/backup';
import { autoBackupsToPrune } from './backupNames';
import { APP_NAME } from '@/config';
import { localStore } from '@/data/local';
import { isDesktopApp } from './openUrl';

type Rows = Record<string, Record<string, string | number | boolean>>;
type Result = { ok: true; location: string } | { ok: false; reason: string };
export type FolderKind = 'fixed' | 'desktop' | 'browser' | 'none';

const tauri = () => (window as any).__TAURI__;
const hasFsAccess = typeof window !== 'undefined' && 'showDirectoryPicker' in window;
export const folderKind: FolderKind = isDesktopApp ? 'desktop' : hasFsAccess ? 'browser' : 'none';

// ---------- folder handle storage (browser) ----------

function handleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('notes-app-handles', 1) /* old name kept: holds the chosen backup folder */;
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function getHandle(): Promise<any | undefined> {
  const db = await handleDb();
  return new Promise((resolve) => {
    const req = db.transaction('kv').objectStore('kv').get('backupDir');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(undefined);
  });
}
async function setHandle(handle: any) {
  const db = await handleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(handle, 'backupDir');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ---------- helpers ----------

function download(data: Uint8Array, name: string) {
  const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const desktopDir = () => String(localStore.getValue('backupDir') ?? '');
const join = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}/${name}`;

async function pruneDesktop(dir: string, keep: number) {
  const entries: { name: string; isFile: boolean }[] = await tauri().fs.readDir(dir);
  const names = entries.filter((e) => e.isFile).map((e) => e.name);
  for (const name of autoBackupsToPrune(names, keep)) await tauri().fs.remove(join(dir, name));
}

async function pruneBrowser(handle: any, keep: number) {
  const names: string[] = [];
  for await (const [name, entry] of handle.entries()) {
    if (entry.kind === 'file') names.push(name);
  }
  for (const name of autoBackupsToPrune(names, keep)) await handle.removeEntry(name);
}

// ---------- API (same shape as backupIO.ts) ----------

export async function collectImages(_blocks: Rows): Promise<Record<string, string>> {
  return {}; // web images are already data URLs inside the notes
}

/** Images from an iOS/Android backup ("doc:images/x") become inline data URLs on web. */
export async function prepareImport(b: Backup): Promise<Backup['tables']> {
  const images = b.images ?? {};
  if (!Object.keys(images).length) return b.tables;
  const blocks: Rows = {};
  for (const [id, row] of Object.entries(b.tables.blocks ?? {})) {
    const src = String(row.image ?? '');
    const rel = src.startsWith('doc:') ? src.slice(4) : '';
    if (rel && images[rel]) {
      const mime = rel.endsWith('.png') ? 'image/png' : rel.endsWith('.gif') ? 'image/gif' : rel.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      blocks[id] = { ...row, image: `data:${mime};base64,${images[rel]}` };
    } else blocks[id] = row;
  }
  return { ...b.tables, blocks };
}

export function currentFolderLabel(): string {
  if (folderKind === 'desktop') return desktopDir();
  if (folderKind === 'browser') return String(localStore.getValue('backupDirLabel') ?? '');
  return '';
}

export async function backupFolderReady(): Promise<boolean> {
  if (folderKind === 'desktop') return !!desktopDir();
  if (folderKind === 'browser') {
    const handle = await getHandle().catch(() => undefined);
    if (!handle) return false;
    return (await handle.queryPermission({ mode: 'readwrite' })) === 'granted';
  }
  return false;
}

/** Browser folders need the user's OK again after a restart (must be called from a click). */
export async function requestFolderPermission(): Promise<boolean> {
  if (folderKind !== 'browser') return backupFolderReady();
  const handle = await getHandle().catch(() => undefined);
  if (!handle) return false;
  return (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';
}

export async function chooseFolder(): Promise<string | null> {
  if (folderKind === 'desktop') {
    const dir = await tauri().dialog.open({ directory: true, multiple: false, title: 'Choose a folder for daily backups' });
    if (!dir || Array.isArray(dir)) return null;
    localStore.setValue('backupDir', String(dir));
    return String(dir);
  }
  if (folderKind === 'browser') {
    try {
      // Keeps the old app name: the browser remembers the last folder per id.
      const handle = await (window as any).showDirectoryPicker({ id: 'simple-notes-backups', mode: 'readwrite' });
      await setHandle(handle);
      localStore.setValue('backupDirLabel', handle.name);
      return handle.name;
    } catch {
      return null; // cancelled
    }
  }
  return null;
}

export async function writeToBackupFolder(data: Uint8Array, name: string, keep: number): Promise<Result> {
  if (folderKind === 'desktop') {
    const dir = desktopDir();
    if (!dir) return { ok: false, reason: 'no backup folder chosen' };
    await tauri().fs.writeFile(join(dir, name), data);
    await pruneDesktop(dir, keep).catch(() => {});
    return { ok: true, location: dir };
  }
  if (folderKind === 'browser') {
    const handle = await getHandle().catch(() => undefined);
    if (!handle) return { ok: false, reason: 'no backup folder chosen' };
    if ((await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') return { ok: false, reason: 'folder permission needed' };
    const file = await handle.getFileHandle(name, { create: true });
    const w = await file.createWritable();
    await w.write(data);
    await w.close();
    await pruneBrowser(handle, keep).catch(() => {});
    return { ok: true, location: handle.name };
  }
  return { ok: false, reason: 'this browser cannot write to folders' };
}

export async function exportFile(data: Uint8Array, name: string): Promise<Result> {
  if (folderKind === 'desktop') {
    const path = await tauri().dialog.save({
      title: 'Save backup',
      defaultPath: desktopDir() ? join(desktopDir(), name) : name,
      filters: [{ name: `${APP_NAME} backup`, extensions: ['zip'] }],
    });
    if (!path) return { ok: false, reason: 'cancelled' };
    await tauri().fs.writeFile(String(path), data);
    return { ok: true, location: String(path) };
  }
  download(data, name);
  return { ok: true, location: 'Downloads' };
}

/** Before "Replace": keep the current notes somewhere safe. */
export async function saveSafetyBackup(data: Uint8Array, name: string): Promise<Result> {
  if (await backupFolderReady()) {
    const res = await writeToBackupFolder(data, name, Number.MAX_SAFE_INTEGER);
    if (res.ok) return { ok: true, location: `${res.location}/${name}` };
  }
  if (folderKind === 'desktop') return exportFile(data, name);
  download(data, name);
  return { ok: true, location: `Downloads/${name}` };
}

/** The picked backup file's bytes (.zip, or an older .json); null if cancelled. */
export async function pickFile(): Promise<Uint8Array | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['.zip', 'application/zip', 'application/x-zip-compressed', '.json', 'application/json'],
  });
  if (res.canceled || !res.assets?.length) return null;
  const asset: any = res.assets[0];
  const buf: ArrayBuffer = asset.file?.arrayBuffer ? await asset.file.arrayBuffer() : await (await fetch(asset.uri)).arrayBuffer();
  return new Uint8Array(buf);
}
