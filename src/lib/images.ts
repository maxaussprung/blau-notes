// iOS / Android: a picked image is kept as the original file – the photo library's own bytes, no downscaling – in
// the device's image storage (Documents/notit-images, src/lib/imageStore.ts), like on web and desktop. The block
// stores only its `img:` reference (src/data/imageRefs.ts); sync (src/data/imageSync.ts) and backups carry the file.
// Images picked before this are files in Documents/images, referenced as "doc:images/…"; they show as before.
import * as ImagePicker from 'expo-image-picker';
import { File, Paths } from 'expo-file-system';
import { useEffect, useReducer } from 'react';
import { extensionFor, imageRef, MAX_IMAGE_BYTES, MAX_IMAGE_LABEL, parseImageRef } from '@/data/imageRefs';
import { adoptImageFile, imageFile, imageStore } from './imageStore';

type PickedImage = { src: string; aspect: number };
/** The picked image; `error`: it can't be added (plain words, for a toast); null: cancelled. */
export type PickResult = PickedImage | { error: string } | null;

export async function pickImage(): Promise<PickResult> {
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    // The photo library's own bytes ("Compatible" would re-encode even PNGs). HEIC stays HEIC, like on web.
    preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Current,
  });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const picked = new File(a.uri);
  if ((a.fileSize ?? picked.size ?? 0) > MAX_IMAGE_BYTES) return { error: `This image is larger than ${MAX_IMAGE_LABEL}, so it can’t be added.` };
  try {
    const ext = extensionFor(a.mimeType ?? '', a.fileName || a.uri);
    const name = `${await picked.digest('SHA-256')}.${ext}`;
    await adoptImageFile(name, picked);
    return { src: imageRef(name), aspect: a.width && a.height ? a.width / a.height : 1.5 };
  } catch {
    return { error: 'This image couldn’t be saved on this device. Is the storage full?' };
  }
}

/** What an image block shows right now: `{ uri }`, or `{ missing: true }` for an `img:` file not on this device (yet). */
export function imageSource(src: string): { uri: string } | { missing: true } {
  const name = parseImageRef(src)?.name;
  if (!name) return { uri: resolveImage(src) };
  const f = imageFile(name);
  return f.exists ? { uri: f.uri } : { missing: true };
}

/**
 * What an image block shows. An `img:` file that isn't here yet shows "not on this device yet" until sync or a
 * backup brings it, then the block shows it.
 */
export function useImageSource(src: string): { uri: string } | { missing: true } | null {
  const [, arrived] = useReducer((n: number) => n + 1, 0);
  const name = parseImageRef(src)?.name;
  useEffect(() => (name ? imageStore.onAdded((n) => {
            if (n === name) arrived();
          }) : undefined), [name]);
  return imageSource(src);
}

/** "doc:images/x" → the file in the current Documents folder; anything else as it is. */
export function resolveImage(src: string): string {
  if (src.startsWith('doc:')) return new File(Paths.document, src.slice(4)).uri;
  return src;
}
