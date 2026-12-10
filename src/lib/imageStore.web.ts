/**
 * Web + desktop: image files (src/data/imageRefs.ts) live in their own IndexedDB database, `notit-images`,
 * outside the notes store: one object store `images` of Blobs, keyed by file name (`<sha256>.<ext>`). Files are
 * only ever added – the app never deletes one (see docs/hard-truths.md).
 */
import { parseImageRef, typeOfExtension } from '@/data/imageRefs';
import type { ImageStore } from './imageStore';

const DB_NAME = 'notit-images';
const STORE = 'images';

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((e) => {
    opening = null; // try again next time (e.g. storage briefly unavailable)
    throw e;
  });
  return opening;
}

function request<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const tx = d.transaction(STORE, mode);
        const req = run(tx.objectStore(STORE));
        let result: T;
        req.onsuccess = () => (result = req.result);
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error ?? req.error);
        tx.onabort = () => reject(tx.error ?? new Error('aborted'));
      }),
  );
}

const listeners = new Set<(name: string) => void>();

/** Here a stored file is a Blob (with its type), which can be shown through an object URL (src/lib/imageUrls.ts). */
export const imageStore: ImageStore & { read(name: string): Promise<Blob | null> } = {
  async has(name) {
    return (await request('readonly', (s) => s.count(name))) > 0;
  },
  async read(name) {
    const v = await request<unknown>('readonly', (s) => s.get(name));
    return v instanceof Blob ? v : null;
  },
  async write(name, bytes) {
    const type = typeOfExtension(parseImageRef(`img:${name}`)?.ext ?? '');
    await request('readwrite', (s) => s.put(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }), name));
    for (const l of [...listeners]) l(name);
  },
  onAdded(listener) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
