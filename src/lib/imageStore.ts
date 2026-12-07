/**
 * Where a device keeps `img:` image files (src/data/imageRefs.ts). Web and desktop: IndexedDB
 * (imageStore.web.ts). iOS/Android don't create such images yet – they keep theirs as `doc:images/…` files – so
 * there is no store here: `img:` images from other devices show "not on this device yet" and aren't synced.
 */
export type ImageStore = {
  has(name: string): Promise<boolean>;
  read(name: string): Promise<Blob | null>;
  /** Adds the file (never replaces it with other bytes: the name is its hash). */
  write(name: string, blob: Blob): Promise<void>;
  /** Called after a file was added (picked, downloaded, restored from a backup). Returns the unsubscribe. */
  onAdded(listener: (name: string) => void): () => void;
};

export const imageStore: ImageStore | null = null;
