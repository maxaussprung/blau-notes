/**
 * Live sync of one notebook (a MergeableStore) through the end-to-end encrypted sync server (src/data/syncClient.ts).
 *
 * The server can't merge encrypted data, so it keeps each notebook as numbered segments, and devices do the
 * merging (by each cell's stamp, as TinyBase always does):
 *
 * - Pull: fetch every segment after this device's cursor, decrypt, merge into the store. A device that is behind
 *   the latest snapshot gets the snapshot first. The first pull of a session starts at 0 (the cursor isn't kept),
 *   so a session starts with the latest snapshot plus the changes after it.
 * - Push: what this device has that the server doesn't is uploaded as one changes segment. "What the server has"
 *   is a shadow store: everything pulled plus everything pushed in this session. Edits made offline, or before the
 *   app was restarted, are found the same way – by comparing stamps with the shadow after the first pull.
 * - Compact: once enough change segments pile up and this device is caught up (its cursor is the head), it uploads
 *   the shadow as a snapshot covering its cursor; the server then deletes the segments it covers. A snapshot only
 *   ever covers segments this device has merged, so nothing another device uploaded is lost, and a device that is
 *   behind gets the snapshot instead of what was deleted.
 *
 * Changes from other open devices arrive within a second or two: the account's long-poll says when a notebook's
 * head moved. Failures are retried in the background, waiting longer each time.
 */
import { strFromU8, strToU8, unzlibSync, zlibSync } from 'fflate';
import { createMergeableStore, type MergeableChanges, type MergeableContent, type MergeableStore } from 'tinybase';
import type { ImageStore } from '@/lib/imageStore';
import { startImageSync, type ImageTransport } from './imageSync';

/** One segment as the notebook API returns it: decrypted (null when it doesn't open with this key). */
type PulledSegment = { seq: number; kind: 'changes' | 'snapshot'; plain: Uint8Array | null };
export type PullResult = {
  segments: PulledSegment[];
  cursor: number;
  head: number;
  more: boolean;
  uncovered: { count: number; bytes: number };
  snapshotBytes: number;
};

/** What notebookSync needs from the server for one notebook (src/data/syncClient.ts makes it; encrypts and decrypts). */
export type NotebookApi = {
  pull(after: number): Promise<PullResult>;
  pushChanges(plain: Uint8Array): Promise<number>;
  pushSnapshot(plain: Uint8Array, covers: number): Promise<number>;
  images: ImageTransport;
  /** Calls `listener` with the notebook's head whenever the server says it moved. Returns the unsubscribe. */
  onHead(listener: (head: number) => void): () => void;
};

type NotebookSyncStatus = 'connecting' | 'syncing' | 'synced' | 'offline' | 'refused' | 'error';

export type NotebookSyncOptions = {
  /**
   * Status for the UI: connecting → syncing → synced; offline / refused / error with a plain-language detail and the
   * kind of failure (SyncErrorKind, e.g. 'full'; '' otherwise).
   */
  onStatus?: (status: NotebookSyncStatus, detail: string, kind: string) => void;
  /** During the first pull of the session: how far it got (segment number `done` of the head `total`). */
  onProgress?: (done: number, total: number) => void;
  /** After other devices' changes were merged in; `first` for the first pull of the session (also when it brought nothing). */
  onMerged?: (first: boolean) => void;
  /** The device's image files; null/undefined: images aren't synced. */
  images?: { local: ImageStore; minRetryMs?: number; maxRetryMs?: number; debounceMs?: number } | null;
  /** Quiet time after a local edit before it is uploaded. */
  debounceMs?: number;
  minRetryMs?: number;
  maxRetryMs?: number;
  /** Compact once this many change segments (or this many bytes, or more than the snapshot) are uncovered. */
  compactCount?: number;
  compactBytes?: number;
};

export type NotebookSync = {
  /** Sync now (e.g. when the app comes back to the foreground). */
  kick(): void;
  stop(): void;
};

type Stamped = [unknown, string?, number?];
type StampMap = Record<string, Stamped>;

/**
 * The part of `local` that `base` doesn't have: every cell and value whose stamp is newer in `local` (or missing in
 * `base`), with the stamps of the tables and rows around them. Null when there is nothing.
 */
export function newerChanges(local: MergeableContent, base: MergeableContent): MergeableChanges | null {
  const [lTables, lValues] = local as unknown as [Stamped, Stamped];
  const [bTables, bValues] = base as unknown as [Stamped, Stamped];
  let found = false;
  const newer = (l: Stamped, b: Stamped | undefined) => !b || (l[1] ?? '') > (b[1] ?? '');

  const tablesOut: Record<string, Stamped> = {};
  const bTableMap = (bTables[0] ?? {}) as StampMap;
  for (const [tableId, lTable] of Object.entries((lTables[0] ?? {}) as StampMap)) {
    const bTable = bTableMap[tableId];
    if (bTable && bTable[2] === lTable[2]) continue; // same hash: nothing differs
    const bRows = (bTable?.[0] ?? {}) as StampMap;
    const rowsOut: Record<string, Stamped> = {};
    for (const [rowId, lRow] of Object.entries(lTable[0] as StampMap)) {
      const bRow = bRows[rowId];
      if (bRow && bRow[2] === lRow[2]) continue;
      const bCells = (bRow?.[0] ?? {}) as StampMap;
      const cellsOut: Record<string, Stamped> = {};
      for (const [cellId, lCell] of Object.entries(lRow[0] as StampMap)) {
        if (newer(lCell, bCells[cellId])) cellsOut[cellId] = [lCell[0], lCell[1]];
      }
      if (Object.keys(cellsOut).length) rowsOut[rowId] = [cellsOut, lRow[1]];
    }
    if (Object.keys(rowsOut).length) {
      tablesOut[tableId] = [rowsOut, lTable[1]];
      found = true;
    }
  }
  const valuesOut: Record<string, Stamped> = {};
  const bValueMap = (bValues[0] ?? {}) as StampMap;
  for (const [valueId, lValue] of Object.entries((lValues[0] ?? {}) as StampMap)) {
    if (newer(lValue, bValueMap[valueId])) {
      valuesOut[valueId] = [lValue[0], lValue[1]];
      found = true;
    }
  }
  if (!found) return null;
  return [[tablesOut, lTables[1]], [valuesOut, lValues[1]], 1] as unknown as MergeableChanges;
}

/** Changes or content → the bytes that get encrypted (JSON, compressed). */
export const encodeContent = (c: MergeableChanges | MergeableContent) => zlibSync(strToU8(JSON.stringify(c)), { level: 6 });

/** The bytes of a segment → changes or content; null when they aren't. */
export function decodeContent(bytes: Uint8Array): MergeableChanges | MergeableContent | null {
  try {
    const c = JSON.parse(strFromU8(unzlibSync(bytes)));
    const stamp = (s: unknown) => Array.isArray(s) && typeof s[0] === 'object' && s[0] !== null;
    return Array.isArray(c) && stamp(c[0]) && stamp(c[1]) ? (c as MergeableChanges) : null;
  } catch {
    return null;
  }
}

const UNREADABLE = 'Some synced changes can’t be read with this sync key. They were skipped.';

export function startNotebookSync(api: NotebookApi, store: MergeableStore, o: NotebookSyncOptions = {}): NotebookSync {
  const debounce = o.debounceMs ?? 300;
  const minRetry = o.minRetryMs ?? 1000;
  const maxRetry = o.maxRetryMs ?? 30_000;
  const compactCount = o.compactCount ?? 50;
  const compactBytes = o.compactBytes ?? 256 * 1024;
  const status = (s: NotebookSyncStatus, detail = '', kind = '') => o.onStatus?.(s, detail, kind);

  /** What the server has, as far as this session knows (see the top of this file). */
  const shadow = createMergeableStore();
  let cursor = 0;
  let head = 0;
  let pulled = false;
  /** A local edit since the last push (true at first: edits from before this session). */
  let dirty = true;
  /** Remote changes are being merged: not a local edit. */
  let applying = false;
  let stopped = false;
  let unreadable = false;
  let uncovered = { count: 0, bytes: 0 };
  let snapshotBytes = 0;
  let retryMs = minRetry;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  let again = false;

  const images = o.images
    ? startImageSync(store, api.images, {
        local: o.images.local,
        minRetryMs: o.images.minRetryMs,
        maxRetryMs: o.images.maxRetryMs,
        debounceMs: o.images.debounceMs,
      })
    : null;

  function merge(c: MergeableChanges | MergeableContent) {
    applying = true;
    try {
      shadow.applyMergeableChanges(c);
      store.applyMergeableChanges(c);
    } finally {
      applying = false;
    }
  }

  async function pull(): Promise<boolean> {
    let merged = false;
    for (;;) {
      const r = await api.pull(cursor);
      if (stopped) return merged;
      for (const seg of r.segments) {
        const c = seg.plain && decodeContent(seg.plain);
        if (!c) {
          unreadable = true; // another key's data, or damaged: skip it rather than stop syncing
          continue;
        }
        merge(c);
        merged = true;
      }
      cursor = r.cursor;
      head = Math.max(head, r.head);
      if (!pulled) o.onProgress?.(Math.min(cursor, head), head);
      uncovered = r.uncovered;
      snapshotBytes = r.snapshotBytes;
      if (!r.more) return merged;
    }
  }

  async function push() {
    if (!dirty) return;
    dirty = false;
    const changes = newerChanges(store.getMergeableContent(), shadow.getMergeableContent());
    if (!changes) return;
    const bytes = encodeContent(changes);
    try {
      const seq = await api.pushChanges(bytes);
      shadow.applyMergeableChanges(changes);
      // Nobody else uploaded in between: this device has everything up to its own segment.
      if (seq === cursor + 1) cursor = seq;
      head = Math.max(head, seq);
      uncovered = { count: uncovered.count + 1, bytes: uncovered.bytes + bytes.length };
    } catch (err) {
      dirty = true;
      throw err;
    }
  }

  async function compact() {
    if (cursor !== head || cursor === 0) return;
    if (uncovered.count < compactCount && uncovered.bytes < Math.max(compactBytes, snapshotBytes)) return;
    const bytes = encodeContent(shadow.getMergeableContent());
    try {
      const seq = await api.pushSnapshot(bytes, cursor);
      if (seq === cursor + 1) cursor = seq; // else someone uploaded meanwhile: the next pull fetches it
      head = Math.max(head, seq);
      uncovered = { count: 0, bytes: 0 };
      snapshotBytes = bytes.length;
    } catch (err) {
      // Another device compacted first, or changes arrived meanwhile: fine, try again another time.
      if ((err as { kind?: string }).kind !== 'conflict') throw err;
    }
  }

  async function cycle() {
    const first = !pulled;
    if (first) status('syncing');
    const merged = await pull();
    if (stopped) return;
    pulled = true;
    if (merged || first) o.onMerged?.(first);
    await push();
    if (stopped) return;
    await compact();
    if (stopped) return;
    status('synced', unreadable ? UNREADABLE : '');
    if (merged || first) void images?.kick();
  }

  function failed(err: unknown) {
    const e = err as { kind?: string; message?: string };
    const msg = e?.message ?? '';
    const kind = e?.kind ?? '';
    if (kind === 'offline') status('offline', msg, kind);
    else if (kind === 'unknown-key') status('refused', msg, kind);
    else status('error', msg || 'Sync failed. It is tried again in the background.', kind);
    // A notebook deleted on the server isn't tried again; a full server only now and then.
    if (e?.kind === 'gone') return;
    const wait = e?.kind === 'full' || e?.kind === 'unknown-key' ? maxRetry : retryMs;
    retryMs = Math.min(retryMs * 2, maxRetry);
    schedule(wait);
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
        try {
          await cycle();
          retryMs = minRetry;
        } catch (err) {
          if (!stopped) failed(err);
          return;
        }
      } while (again && !stopped);
    })().finally(() => {
      running = null;
    });
    return running;
  }

  function schedule(ms: number) {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      void run();
    }, ms);
  }

  const txListener = store.addDidFinishTransactionListener(() => {
    if (applying || stopped) return;
    dirty = true;
    if (pulled) schedule(debounce);
  });
  const unHead = api.onHead((h) => {
    if (h > cursor) schedule(0);
  });

  status('connecting');
  schedule(0);

  return {
    kick() {
      retryMs = minRetry;
      schedule(0);
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      store.delListener(txListener);
      unHead();
      images?.stop();
    },
  };
}
