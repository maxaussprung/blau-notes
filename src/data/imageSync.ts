/**
 * Image files travel next to the notes, not inside them (src/data/imageRefs.ts). While a notebook syncs
 * (src/data/notebookSync.ts), each image its notes refer to is checked once per session through an image
 * transport – the sync server's encrypted image files of that notebook (src/data/syncClient.ts): a file this device
 * has and the server lacks is uploaded; a file the server has and this device lacks is downloaded, and kept only if
 * its bytes match its name. What can't be done yet – the other device hasn't uploaded it, the device is offline,
 * the space on the server is full – is tried again later, quietly, waiting longer each time. Nothing here blocks
 * typing: it all runs in the background.
 */
import type { MergeableStore } from 'tinybase';
import type { ImageStore } from '@/lib/imageStore';
import { sha256Hex } from '@/lib/sha256';
import { parseImageRef, referencedImages, typeOfExtension } from './imageRefs';

/** Where a notebook's image files are kept on the server. Throws a SyncError (src/data/syncClient.ts) on failure. */
export type ImageTransport = {
  has(name: string): Promise<boolean>;
  /** The file's bytes, decrypted; null when the server doesn't have it. */
  download(name: string): Promise<Uint8Array | null>;
  upload(name: string, bytes: Uint8Array): Promise<void>;
};

export type ImageSyncOptions = {
  local: ImageStore;
  /** First wait before trying again (doubles each time, up to maxRetryMs). */
  minRetryMs?: number;
  maxRetryMs?: number;
  /** Quiet time after an image reference changed before checking. */
  debounceMs?: number;
};

/** ok: in place on both sides · skip: the server will never take it (too big) · later: try again later ·
 * stop: the server can't be used right now (offline, unknown key, full). */
type Outcome = 'ok' | 'skip' | 'later' | 'stop';

const STOP = new Set(['offline', 'unknown-key', 'not-a-server', 'full', 'gone']);

function outcomeOf(err: unknown): Outcome {
  const kind = (err as { kind?: string } | null)?.kind;
  if (kind === 'too-big') return 'skip';
  return kind && STOP.has(kind) ? 'stop' : 'later';
}

export function startImageSync(store: MergeableStore, transport: ImageTransport, o: ImageSyncOptions) {
  const minRetry = o.minRetryMs ?? 5000;
  const maxRetry = o.maxRetryMs ?? 5 * 60_000;
  const debounce = o.debounceMs ?? 500;
  /** Images known to be on this device and on the server (for this session). */
  const settled = new Set<string>();
  let stopped = false;
  let running: Promise<void> | null = null;
  let again = false;
  let retryMs = minRetry;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function syncOne(name: string): Promise<Outcome> {
    if (await o.local.has(name)) {
      if (await transport.has(name)) return 'ok';
      const blob = await o.local.read(name);
      if (!blob) return 'later';
      await transport.upload(name, new Uint8Array(await blob.arrayBuffer()));
      return 'ok';
    }
    const bytes = await transport.download(name);
    if (!bytes) return 'later'; // the device that has it hasn't uploaded it yet
    const ref = parseImageRef(`img:${name}`)!;
    if ((await sha256Hex(bytes)) !== ref.hash) return 'later'; // not the right file: fetch it again later
    await o.local.write(name, new Blob([bytes as Uint8Array<ArrayBuffer>], { type: typeOfExtension(ref.ext) }));
    return 'ok';
  }

  /** One round over every referenced image; true when something has to be tried again later. */
  async function pass(): Promise<boolean> {
    let later = false;
    for (const name of referencedImages(store.getTable('blocks'))) {
      if (stopped) return false;
      if (settled.has(name)) continue;
      const r = await syncOne(name).catch(outcomeOf);
      if (r === 'stop') return true;
      if (r === 'later') later = true;
      else settled.add(name);
    }
    return later;
  }

  function schedule(ms: number) {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      run();
    }, ms);
  }

  function run(): Promise<void> {
    if (stopped) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        if (await pass()) {
          if (!stopped && !again) schedule(retryMs);
          retryMs = Math.min(retryMs * 2, maxRetry);
        } else retryMs = minRetry;
      } while (again && !stopped);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  /** Check now (after notes were exchanged); waiting retries start over from the shortest wait. */
  function kick(): Promise<void> {
    retryMs = minRetry;
    if (timer) clearTimeout(timer);
    timer = undefined;
    return run();
  }

  // A new image block here, or one arriving from another device: check soon.
  const listener = store.addCellListener('blocks', null, 'image', () => {
    retryMs = minRetry;
    schedule(debounce);
  });

  return {
    kick,
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      store.delListener(listener);
    },
  };
}
