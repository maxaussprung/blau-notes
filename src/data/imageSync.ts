/**
 * Image files travel next to the notes, not inside them (src/data/imageRefs.ts): the notes sync over the WebSocket
 * (src/data/sync.ts), the files over plain HTTP to the same server, signed in with the same user name and access
 * key:
 *
 *   HEAD / GET / PUT  <server>/images/<user>/<sha256>.<ext>     Authorization: Bearer <access key>
 *
 * After every exchange of notes, and whenever an image reference changes, each image the notes refer to is
 * checked once per connection: a file this device has and the server lacks is uploaded; a file the server has and
 * this device lacks is downloaded (and kept only if its bytes match its name). What can't be done yet – the other
 * device hasn't uploaded it, the device is offline, or the server is older and has no image storage – is tried
 * again later, quietly, waiting longer each time. Nothing here blocks typing: it all runs in the background.
 *
 * Every answer of a server that stores images carries the `X-Notit-Images` header. Without it (an older server
 * answering with its web app, a proxy's error page) nothing is uploaded or believed.
 */
import type { ImageStore } from '@/lib/imageStore';
import { sha256Hex } from '@/lib/sha256';
import { parseImageRef, referencedImages, typeOfExtension } from './imageRefs';
import { store } from './store';

const IMAGES_HEADER = 'X-Notit-Images';

export type ImageSyncTarget = {
  /** The server's http(s) address as normalizeServer() returns it (no trailing slash). */
  server: string;
  user: string;
  key: string;
};

export type ImageSyncOptions = {
  local: ImageStore;
  fetch?: typeof fetch;
  /** First wait before trying again (doubles each time, up to maxRetryMs). */
  minRetryMs?: number;
  maxRetryMs?: number;
  /** Quiet time after an image reference changed before checking. */
  debounceMs?: number;
};

const imageUrl = (t: ImageSyncTarget, name: string) => `${t.server}/images/${encodeURIComponent(t.user)}/${name}`;

/** ok: in place on both sides · skip: the server will never take it (too big, doesn't match its name) ·
 * later: try again later · stop: the server can't be used right now (offline, refused, no image storage). */
type Outcome = 'ok' | 'skip' | 'later' | 'stop';

export function startImageSync(t: ImageSyncTarget, o: ImageSyncOptions) {
  const doFetch = o.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const minRetry = o.minRetryMs ?? 5000;
  const maxRetry = o.maxRetryMs ?? 5 * 60_000;
  const debounce = o.debounceMs ?? 500;
  const auth = { Authorization: `Bearer ${t.key}` };
  /** Images known to be on this device and on the server (for this connection). */
  const settled = new Set<string>();
  let stopped = false;
  let running: Promise<void> | null = null;
  let again = false;
  let retryMs = minRetry;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** A response from a server with image storage; 'stop' for anything else. */
  async function call(url: string, init: RequestInit): Promise<Response | 'stop'> {
    try {
      const res = await doFetch(url, init);
      if (!res.headers.get(IMAGES_HEADER) || res.status === 401) return 'stop';
      return res;
    } catch {
      return 'stop'; // offline, or an older server refusing the cross-origin request
    }
  }

  async function syncOne(name: string): Promise<Outcome> {
    const url = imageUrl(t, name);
    if (await o.local.has(name)) {
      const head = await call(url, { method: 'HEAD', headers: auth });
      if (head === 'stop') return 'stop';
      if (head.status === 200) return 'ok';
      if (head.status !== 404) return 'later';
      const blob = await o.local.read(name);
      if (!blob) return 'later';
      const put = await call(url, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/octet-stream' }, body: blob });
      if (put === 'stop') return 'stop';
      if (put.status === 200 || put.status === 201) return 'ok';
      return put.status === 413 || put.status === 400 ? 'skip' : 'later';
    }
    const res = await call(url, { method: 'GET', headers: auth });
    if (res === 'stop') return 'stop';
    if (res.status !== 200) return 'later'; // 404: the device that has it hasn't uploaded it yet
    const bytes = new Uint8Array(await res.arrayBuffer());
    const ref = parseImageRef(`img:${name}`)!;
    if ((await sha256Hex(bytes)) !== ref.hash) return 'later'; // damaged on the way: fetch it again later
    await o.local.write(name, new Blob([bytes], { type: typeOfExtension(ref.ext) }));
    return 'ok';
  }

  /** One round over every referenced image; true when something has to be tried again later. */
  async function pass(): Promise<boolean> {
    let later = false;
    for (const name of referencedImages(store.getTable('blocks'))) {
      if (stopped) return false;
      if (settled.has(name)) continue;
      const r = await syncOne(name).catch((): Outcome => 'later');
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

  /** Check now (after an exchange of notes); waiting retries start over from the shortest wait. */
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
