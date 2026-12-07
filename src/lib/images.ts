// Native: copy picked images into the app's document directory so they survive.
import * as ImagePicker from 'expo-image-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { parseImageRef } from '@/data/imageRefs';
import { newId } from './id';

type PickedImage = { src: string; aspect: number };
/** The picked image; `error`: it can't be added (plain words, for a toast); null: cancelled. */
export type PickResult = PickedImage | { error: string } | null;

/** Images are stored as "doc:images/<file>" so the path survives app updates (iOS moves the container). */
export async function pickImage(): Promise<PickResult> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const ext = (a.fileName?.split('.').pop() || 'jpg').toLowerCase();
  const dir = new Directory(Paths.document, 'images');
  if (!dir.exists) dir.create({ intermediates: true });
  const name = `${newId()}.${ext}`;
  await new File(a.uri).copy(new File(dir, name));
  return { src: `doc:images/${name}`, aspect: a.width && a.height ? a.width / a.height : 1.5 };
}

/**
 * What an image block shows. `img:` files (added on web or desktop, src/data/imageRefs.ts) aren't kept on
 * iOS/Android yet (src/lib/imageStore.ts): they show as "not on this device yet".
 */
export function useImageSource(src: string): { uri: string } | { missing: true } | null {
  return parseImageRef(src) ? { missing: true } : { uri: resolveImage(src) };
}

/** "doc:images/x" → the file in the current Documents folder; anything else as it is. */
export function resolveImage(src: string): string {
  if (src.startsWith('doc:')) return new File(Paths.document, src.slice(4)).uri;
  return src;
}
