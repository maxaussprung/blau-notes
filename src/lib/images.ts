// Native: copy picked images into the app's document directory so they survive.
import * as ImagePicker from 'expo-image-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { newId } from './id';

export type PickedImage = { src: string; aspect: number };

/** Images are stored as "doc:images/<file>" so the path survives app updates (iOS moves the container). */
export async function pickImage(): Promise<PickedImage | null> {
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

export function resolveImage(src: string): string {
  if (src.startsWith('doc:')) return new File(Paths.document, src.slice(4)).uri;
  return src;
}
