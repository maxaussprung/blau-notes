/**
 * Image files kept outside the notes store. An image block's `image` cell holds a short, content-addressed
 * reference instead of the picture itself:
 *
 *   img:<sha256 of the file's bytes, 64 lowercase hex>.<extension>      e.g. img:9f86d0…0f00a08.png
 *
 * The part after `img:` is the file's *name*: the key of the file in the device's image storage (IndexedDB
 * `notit-images` on web and desktop) and its key in a backup's `images` (as the whole reference); on the sync
 * server an HMAC of it names the encrypted file (src/lib/syncKey.ts). The same bytes always give the same name, so a file is never stored
 * twice and anyone holding it can check it is the right one.
 *
 * Older references keep working unchanged: data URLs (web, before this) and `doc:images/…` (iOS/Android files picked before the phone's image store).
 */

/** The largest image file that can be added (and that the sync server accepts). */
export const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
export const MAX_IMAGE_LABEL = '50 MB';

const PREFIX = 'img:';
const NAME = /^([0-9a-f]{64})\.([a-z0-9]{1,5})$/;

/** `<hash>.<ext>` → `img:<hash>.<ext>`. */
export const imageRef = (name: string) => `${PREFIX}${name}`;

/** Whether `name` is a valid image file name (`<sha256>.<ext>`). */
export const isImageName = (name: string) => NAME.test(name);

/** The file name and hash of an `img:` reference; null for anything else (data URLs, `doc:` paths, web links). */
export function parseImageRef(src: unknown): { name: string; hash: string; ext: string } | null {
  if (typeof src !== 'string' || !src.startsWith(PREFIX)) return null;
  const name = src.slice(PREFIX.length);
  const m = NAME.exec(name);
  return m ? { name, hash: m[1], ext: m[2] } : null;
}

const EXT_OF_TYPE: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/tiff': 'tiff',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
};
const TYPE_OF_EXT: Record<string, string> = { jpeg: 'image/jpeg' };
for (const [type, ext] of Object.entries(EXT_OF_TYPE)) TYPE_OF_EXT[ext] ??= type;

/** The extension for a picked file: from its type, else from its name, else `img`. */
export function extensionFor(type: string, fileName = ''): string {
  const known = EXT_OF_TYPE[type.toLowerCase()];
  if (known) return known;
  const fromName = /\.([a-z0-9]{1,5})$/i.exec(fileName)?.[1]?.toLowerCase();
  return fromName === 'jpeg' ? 'jpg' : (fromName ?? 'img');
}

/** The type to show a file with, from its extension (`application/octet-stream` when unknown). */
export const typeOfExtension = (ext: string) => TYPE_OF_EXT[ext] ?? 'application/octet-stream';

/**
 * The file names of every `img:` image the notes refer to – also from blocks in the Trash, which can be restored.
 * Sorted, without duplicates.
 */
export function referencedImages(blocks: Record<string, Record<string, unknown>>): string[] {
  const names = new Set<string>();
  for (const row of Object.values(blocks)) {
    const ref = parseImageRef(row.image);
    if (ref) names.add(ref.name);
  }
  return [...names].sort();
}
