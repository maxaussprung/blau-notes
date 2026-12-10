// Web + desktop (Tauri) backup file handling.
//  - Desktop app: any folder you pick (tauri-plugin-dialog + tauri-plugin-fs).
//  - Chromium browsers: a picked folder via the File System Access API (handle kept in IndexedDB).
//  - Other browsers: no folder access – backups are downloaded instead.
import * as DocumentPicker from 'expo-document-picker';
import type { Backup } from '@/data/backup';
import { APP_NAME } from '@/config';
import { imageRef, parseImageRef, referencedImages, typeOfExtension } from '@/data/imageRefs';
import { deviceStore } from '@/data/local';
import { base64ToBytes, bytesToBase64 } from './base64';
import { imageStore } from './imageStore.web';
import { isDesktopApp } from './openUrl';
import { sha256Hex } from './sha256';

type Rows = Record<string, Record<string, string | number | boolean>>;
type Result = { ok: true; location: string } | { ok: false; reason: string };
export type FolderKind = 'fixed' | 'desktop' | 'browser' | 'none';

const tauri = () => (window as any).__TAURI__;
const hasFsAccess = typeof window !== 'undefined' && 'showDirectoryPicker' in window;
export const folderKind: FolderKind = isDesktopApp ? 'desktop' : hasFsAccess ? 'browser' : 'none';

// ---------- small IndexedDB key-value store: the browser's backup folder handle, the pre-update copy ----------

function handleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('notit-handles', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function kvGet(key: string): Promise<any | undefined> {
  const db = await handleDb();
  return new Promise((resolve) => {
    const req = db.transaction('kv').objectStore('kv').get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(undefined);
  });
}
async function kvSet(key: string, value: unknown) {
  const db = await handleDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
const getHandle = () => kvGet('backupDir');
const setHandle = (handle: unknown) => kvSet('backupDir', handle);

// ---------- helpers ----------

function download(data: Uint8Array, name: string) {
  const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: 'application/zip' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const desktopDir = () => String(deviceStore.getValue('backupDir') ?? '');
const join = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}/${name}`;

// ---------- API (same shape as backupIO.ts) ----------

/**
 * The image files the notes refer to (`img:` references, src/data/imageRefs.ts), as base64 keyed by reference – the
 * original bytes. Files not on this device (not synced here yet) can't be included. Older images are data URLs
 * inside the notes and need nothing here.
 */
export async function collectImages(blocks: Rows): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const name of referencedImages(blocks)) {
    const blob = await imageStore.read(name);
    if (blob) out[imageRef(name)] = bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
  }
  return out;
}

/**
 * Restores a backup's `img:` files into the image storage (only when their bytes match their name; files already
 * here are kept). Images from an iOS/Android backup ("doc:images/x") become inline data URLs, as before.
 */
export async function prepareImport(b: Backup): Promise<Backup['tables']> {
  const images = b.images ?? {};
  for (const [key, b64] of Object.entries(images)) {
    const ref = parseImageRef(key);
    if (!ref || (await imageStore.has(ref.name))) continue;
    let bytes: Uint8Array;
    try {
      bytes = base64ToBytes(b64);
    } catch {
      continue; // damaged: the block shows "not on this device yet" (sync may still bring it)
    }
    if ((await sha256Hex(bytes)) !== ref.hash) continue;
    await imageStore.write(ref.name, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: typeOfExtension(ref.ext) }));
  }
  if (!Object.keys(images).some((k) => k.startsWith('images/'))) return b.tables;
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
  if (folderKind === 'browser') return String(deviceStore.getValue('backupDirLabel') ?? '');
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
    deviceStore.setValue('backupDir', String(dir));
    return String(dir);
  }
  if (folderKind === 'browser') {
    try {
      // The browser remembers the last folder per id.
      const handle = await (window as any).showDirectoryPicker({ id: 'notit-backups', mode: 'readwrite' });
      await setHandle(handle);
      deviceStore.setValue('backupDirLabel', handle.name);
      return handle.name;
    } catch {
      return null; // cancelled
    }
  }
  return null;
}

/** Adds the file to the backup folder; nothing else in it is touched (older backups are all kept). */
export async function writeToBackupFolder(data: Uint8Array, name: string): Promise<Result> {
  if (folderKind === 'desktop') {
    const dir = desktopDir();
    if (!dir) return { ok: false, reason: 'no backup folder chosen' };
    await tauri().fs.writeFile(join(dir, name), data);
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
    const res = await writeToBackupFolder(data, name);
    if (res.ok) return { ok: true, location: `${res.location}/${name}` };
  }
  if (folderKind === 'desktop') return exportFile(data, name);
  download(data, name);
  return { ok: true, location: `Downloads/${name}` };
}

/**
 * No backup folder (or it can't be written): keep the copy made before a new version's first start in the app's
 * own storage (IndexedDB). Only the newest such copy is kept – it replaces the previous one; one per notebook (`key`:
 * storageNames().preUpdateKey in src/data/notebooks.ts).
 */
export async function keepPreUpdateCopy(data: Uint8Array, key = 'preUpdateCopy'): Promise<Result> {
  try {
    await kvSet(key, data);
    return { ok: true, location: 'the app' };
  } catch (e: any) {
    return { ok: false, reason: e?.message ?? String(e) };
  }
}

/** The copy kept by keepPreUpdateCopy (zip bytes); null if there is none. */
export async function readPreUpdateCopy(key = 'preUpdateCopy'): Promise<Uint8Array | null> {
  const v = await kvGet(key).catch(() => undefined);
  return v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : null;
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
