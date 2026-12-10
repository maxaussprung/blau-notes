/**
 * Where a device keeps `img:` image files (src/data/imageRefs.ts), outside the notes store. Web and desktop:
 * IndexedDB (imageStore.web.ts). iOS/Android (this file): plain files in the app's Documents folder,
 * `Documents/notit-images/<sha256>.<ext>`. Files are only ever added – the app never deletes one (see
 * docs/hard-truths.md). Older phone images (`doc:images/…`, src/lib/images.ts) stay where they are.
 */
import { Directory, File, Paths } from 'expo-file-system';

/** A stored file: a Blob on web and desktop, the file itself on iOS/Android. */
type ImageFile = { arrayBuffer(): Promise<ArrayBuffer> };

export type ImageStore = {
  has(name: string): Promise<boolean>;
  read(name: string): Promise<ImageFile | null>;
  /** Adds the file (never replaces it with other bytes: the name is its hash). */
  write(name: string, bytes: Uint8Array): Promise<void>;
  /** Called after a file was added (picked, downloaded, restored from a backup). Returns the unsubscribe. */
  onAdded(listener: (name: string) => void): () => void;
};

const FOLDER = 'notit-images';
const SAFE_NAME = /^[\w-]+\.[a-z0-9]{1,5}$/;

function folder(): Directory {
  const dir = new Directory(Paths.document, FOLDER);
  if (!dir.exists) dir.create({ intermediates: true });
  return dir;
}

/** The file for `name` (whether it exists or not); throws for a name that could point outside the folder. */
export function imageFile(name: string): File {
  if (!SAFE_NAME.test(name)) throw new Error('not an image file name');
  return new File(folder(), name);
}

const listeners = new Set<(name: string) => void>();
const added = (name: string) => [...listeners].forEach((l) => l(name));

/**
 * Puts a new file under `name`: written under a temporary name first (by `fill`), then renamed, so a full disk
 * never leaves half a file under the real name. A file already there is kept.
 */
async function place(name: string, fill: (part: File) => Promise<void>): Promise<void> {
  const f = imageFile(name);
  if (f.exists) return;
  const part = new File(folder(), `${name}.part`);
  if (part.exists) part.delete();
  try {
    await fill(part);
    await part.move(f);
  } catch (e) {
    if (part.exists) part.delete();
    throw e;
  }
  added(name);
}

/** Adds a file that is already on the device (a picked photo) under `name`, without reading it into memory. */
export const adoptImageFile = (name: string, from: File) => place(name, (part) => from.copy(part));

export const imageStore: ImageStore = {
  async has(name) {
    return imageFile(name).exists;
  },
  async read(name) {
    const f = imageFile(name);
    return f.exists ? f : null;
  },
  write: (name, bytes) =>
    place(name, async (part) => {
      part.create();
      await part.write(bytes);
    }),
  onAdded(listener) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
