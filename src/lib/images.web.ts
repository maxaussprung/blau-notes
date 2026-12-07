// Web / desktop: a picked image is kept as the original file – same bytes, same format, no downscaling – in the
// device's image storage (IndexedDB, src/lib/imageStore.web.ts). The block stores only its `img:` reference
// (src/data/imageRefs.ts); sync (src/data/imageSync.ts) and backups carry the file itself.
// Older blocks keep their data URLs (and web links from pasted HTML) and show them as before.
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useSyncExternalStore } from 'react';
import { extensionFor, imageRef, MAX_IMAGE_BYTES, MAX_IMAGE_LABEL, parseImageRef, typeOfExtension } from '@/data/imageRefs';
import { imageStore } from './imageStore.web';
import { createImageUrls } from './imageUrls';
import { sha256Hex } from './sha256';

export type PickedImage = { src: string; aspect: number };
/** The picked image; `error`: it can't be added (plain words, for a toast); null: cancelled. */
export type PickResult = PickedImage | { error: string } | null;

/** Keeps `file` (unchanged) in the image storage and returns its reference. */
export async function addImageFile(file: Blob, fileName = '', width = 0, height = 0): Promise<PickedImage | { error: string }> {
  if (file.size > MAX_IMAGE_BYTES) return { error: `This image is larger than ${MAX_IMAGE_LABEL}, so it can’t be added.` };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const ext = extensionFor(file.type, fileName);
    const name = `${await sha256Hex(bytes)}.${ext}`;
    if (!(await imageStore.has(name))) await imageStore.write(name, new Blob([bytes], { type: file.type || typeOfExtension(ext) }));
    return { src: imageRef(name), aspect: width > 0 && height > 0 ? width / height : 1.5 };
  } catch {
    return { error: 'This image couldn’t be saved on this device. Is the disk full?' };
  }
}

export async function pickImage(): Promise<PickResult> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'] });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  try {
    const file: Blob = a.file ?? (await (await fetch(a.uri)).blob());
    return await addImageFile(file, a.fileName ?? '', a.width, a.height);
  } finally {
    if (a.uri.startsWith('blob:')) URL.revokeObjectURL(a.uri); // the picker's own URL for the file
  }
}

let urls: ReturnType<typeof createImageUrls> | null = null;
const imageUrls = () => (urls ??= createImageUrls(imageStore));
const noop = () => () => {};

/**
 * What an image block shows: `{ uri }`, `{ missing: true }` for an `img:` file not on this device (yet), or null
 * while it is still being looked up.
 */
export function useImageSource(src: string): { uri: string } | { missing: true } | null {
  const name = parseImageRef(src)?.name;
  useEffect(() => (name ? imageUrls().acquire(name) : undefined), [name]);
  const state = useSyncExternalStore(name ? imageUrls().subscribe : noop, () => (name ? imageUrls().get(name) : src));
  if (!name) return { uri: src };
  return typeof state === 'string' ? { uri: state } : state === null ? { missing: true } : null;
}
