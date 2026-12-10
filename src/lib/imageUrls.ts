/**
 * Object URLs for `img:` image files (web and desktop): an image block on screen holds one for its file; the last
 * block to let go of a file revokes its URL (after a moment, so a block re-mounting – e.g. when moved – doesn't
 * flash). A file that isn't on the device yet is "missing" until it is added (downloaded, restored from a
 * backup), then every block showing it updates.
 */
import type { ImageStore } from './imageStore';

/** The image storage, where a file is read as a Blob (web and desktop). */
type BlobStore = Pick<ImageStore, 'onAdded'> & { read(name: string): Promise<Blob | null> };

/** An object URL; null: not on this device (yet); undefined: still looking. */
export type ImageUrlState = string | null | undefined;

type Entry = { users: number; state: ImageUrlState; revokeTimer?: ReturnType<typeof setTimeout> };

export function createImageUrls(
  local: BlobStore,
  urls: { create: (b: Blob) => string; revoke: (url: string) => void } = {
    create: (b) => URL.createObjectURL(b),
    revoke: (u) => URL.revokeObjectURL(u),
  },
  revokeDelayMs = 2000,
) {
  const entries = new Map<string, Entry>();
  const subscribers = new Set<() => void>();
  const changed = () => subscribers.forEach((s) => s());

  function load(name: string, e: Entry) {
    local
      .read(name)
      .catch(() => null)
      .then((blob) => {
        if (entries.get(name) !== e || e.users === 0 || typeof e.state === 'string') return; // let go meanwhile, or already shown
        e.state = blob ? urls.create(blob) : null;
        changed();
      });
  }

  local.onAdded((name) => {
    const e = entries.get(name);
    if (e && e.state === null) load(name, e);
  });

  return {
    /** Start showing `name`; returns the function that stops. */
    acquire(name: string): () => void {
      let e = entries.get(name);
      if (!e) {
        e = { users: 0, state: undefined };
        entries.set(name, e);
        load(name, e);
      }
      const entry = e;
      entry.users++;
      if (entry.revokeTimer) clearTimeout(entry.revokeTimer);
      entry.revokeTimer = undefined;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        entry.users--;
        if (entry.users > 0) return;
        entry.revokeTimer = setTimeout(() => {
          if (entry.users > 0 || entries.get(name) !== entry) return;
          entries.delete(name);
          if (typeof entry.state === 'string') urls.revoke(entry.state);
        }, revokeDelayMs);
      };
    },
    get: (name: string): ImageUrlState => entries.get(name)?.state,
    subscribe(listener: () => void) {
      subscribers.add(listener);
      return () => void subscribers.delete(listener);
    },
    /** How many object URLs are alive (for checks). */
    alive: () => [...entries.values()].filter((e) => typeof e.state === 'string').length,
  };
}
