/**
 * Sync with a self-hosted notes server (see server/). The server keeps a merged copy per user;
 * devices stay fully usable offline and catch up whenever they reconnect.
 */
import ReconnectingWebSocket from 'reconnecting-websocket';
import { createWsSynchronizer } from 'tinybase/synchronizers/synchronizer-ws-client';
import { imageStore } from '@/lib/imageStore';
import { dropPristineSeed } from './firstRun';
import { startImageSync } from './imageSync';
import { repairTree, treeNeedsRepair } from './model';
import { localStore, setSyncStatus } from './local';
import { store } from './store';

export type SyncConfig = { server: string; user: string; key: string };

/** Same rule as the server's `add-user`. */
export const USER_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOST = new RegExp(`^${LABEL}(?:\\.${LABEL})*$`, 'i');
const IPV6 = /^\[[0-9a-f:.]+\]$/i;

/**
 * Checks and normalises what was typed as the server address.
 * "notes.example.com" / "https://notes.example.com/" / "wss://…" → "https://notes.example.com".
 * Only http, https, ws and wss; a host is required; no spaces, query or fragment.
 */
export function normalizeServer(input: string): { url: string } | { error: string } {
  const s = input.trim();
  if (!s) return { error: 'Enter the address of your notes server.' };
  if (/\s/.test(s)) return { error: 'The server address can’t contain spaces.' };
  const m = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(s);
  if (!m && s.includes('://')) return { error: 'That doesn’t look like a server address.' };
  const scheme = (m?.[1] ?? 'https').toLowerCase();
  if (!['http', 'https', 'ws', 'wss'].includes(scheme)) {
    return { error: 'Use an http(s):// or ws(s):// address, or just the host name.' };
  }
  const rest = m ? m[2] : s;
  if (/[?#]/.test(rest)) return { error: 'The server address can’t contain “?” or “#”.' };
  const slash = rest.indexOf('/');
  const authority = slash < 0 ? rest : rest.slice(0, slash);
  const path = (slash < 0 ? '' : rest.slice(slash)).replace(/\/+$/, '');
  if (authority.includes('@')) return { error: 'Leave the user name out of the address.' };
  const hp = /^(\[[^\]]*\]|[^:]*)(?::(\d{1,5}))?$/.exec(authority);
  const host = hp?.[1] ?? '';
  if (!hp || !host || !(HOST.test(host) || IPV6.test(host))) {
    return { error: 'Enter a valid host name, e.g. notes.example.com.' };
  }
  const port = hp[2];
  if (port && (Number(port) < 1 || Number(port) > 65535)) return { error: 'The port must be between 1 and 65535.' };
  if (path && !/^(\/[A-Za-z0-9._~!$&'()*+,;=:@%-]+)+$/.test(path)) return { error: 'The path in the address isn’t valid.' };
  const httpScheme = scheme === 'ws' ? 'http' : scheme === 'wss' ? 'https' : scheme;
  return { url: `${httpScheme}://${host.toLowerCase()}${port ? `:${port}` : ''}${path}` };
}

export function getSyncConfig(): SyncConfig | null {
  const server = String(localStore.getValue('syncServer') ?? '').trim();
  const user = String(localStore.getValue('syncUser') ?? '').trim().toLowerCase();
  const key = String(localStore.getValue('syncKey') ?? '').trim();
  return server && user && key ? { server, user, key } : null;
}

/** "notes.example.com" / "https://notes.example.com/" → "wss://notes.example.com" (null if invalid). */
function toWsBase(server: string): string | null {
  const n = normalizeServer(server);
  return 'url' in n ? n.url.replace(/^http/i, 'ws') : null;
}

function syncUrl(c: SyncConfig): string | null {
  const base = toWsBase(c.server);
  return base && `${base}/u/${encodeURIComponent(c.user)}?key=${encodeURIComponent(c.key)}`;
}

/** How long a connection attempt may take before the status says the server can't be reached. */
const CONNECT_TIMEOUT_MS = 8000;

/** Quiet time after the last message from the server before the tree is checked (see liveRepair). */
const LIVE_REPAIR_DELAY_MS = 1500;

/**
 * During a live session other devices' changes keep arriving. A merge can break the tree (e.g. a sub-page left
 * without owner block, hidden until the next repair), so check it once the changes have settled and repair only
 * when something is actually broken. repairTree() derives the ids of rows it creates from what it fixes, so two
 * devices repairing the same merge at once write the same rows and converge.
 *
 * The repair is a plain store transaction, not a local edit: it must stay outside the editor's undo history
 * (src/editor/undo.ts records local edits only).
 */
export function liveRepair(delayMs = LIVE_REPAIR_DELAY_MS) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = () => {
    timer = undefined;
    if (treeNeedsRepair()) repairTree();
  };
  return {
    /** Call for every incoming change; the check runs `delayMs` after the last one. */
    schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, delayMs);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
  };
}

/**
 * Starts syncing and returns the stop function right away (safe to call while still connecting).
 * The status follows the real socket: connecting → syncing → synced; offline when the server
 * can't be reached or the connection drops; refused on a bad user/key; error on an invalid
 * address; off once stopped.
 */
export function startSync(c: SyncConfig): () => void {
  const url = syncUrl(c);
  if (!url) {
    setSyncStatus('error', 'The server address isn’t valid. Check it in Settings.');
    return () => setSyncStatus('off');
  }
  const host = url.replace(/^wss?:\/\//, '').split('/')[0];
  setSyncStatus('connecting');

  const ws = new ReconnectingWebSocket(url, [], {
    minReconnectionDelay: 1000,
    maxReconnectionDelay: 30000,
    connectionTimeout: CONNECT_TIMEOUT_MS,
  });
  let synchronizer: Awaited<ReturnType<typeof createWsSynchronizer>> | undefined;
  let refused = false;
  let first = true;
  let stopped = false;
  const repair = liveRepair();
  // Image files go over HTTP next to the socket (src/data/imageSync.ts); none on platforms without an image store.
  const server = normalizeServer(c.server) as { url: string }; // valid: syncUrl() checked it
  const images = imageStore ? startImageSync({ server: server.url, user: c.user, key: c.key }, { local: imageStore }) : null;

  const unreachable = () => {
    if (stopped || refused) return;
    setSyncStatus('offline', `Can’t reach ${host} – retrying in the background.`);
  };
  // No answer at all (wrong host, firewall): don't keep saying "Connecting…" forever.
  const timer = setTimeout(() => ws.readyState !== 1 && unreachable(), CONNECT_TIMEOUT_MS + 500);

  // Exchange everything after each (re)connect so edits made offline go both ways.
  const onConnected = () => {
    if (stopped || !synchronizer) return;
    clearTimeout(timer);
    refused = false;
    setSyncStatus('syncing');
    const s = synchronizer;
    s.load()
      .then(() => s.save())
      .then(() => {
        if (refused || stopped || ws.readyState !== 1) return;
        // Other devices' changes are merged in now: fix what the merge broke (e.g. a sub-page left without owner).
        repairTree();
        if (first) {
          first = false;
          // A fresh device's untouched welcome space makes way for the account's notes (src/data/firstRun.ts).
          dropPristineSeed();
        }
        setSyncStatus('synced');
        // Now the notes say which images there are: upload ours, fetch the others' (in the background).
        void images?.kick();
      })
      .catch(() => {
        // The exchange failed (timeout, connection dropped half-way): don't stay on "Syncing…" – say so and
        // reconnect, which exchanges everything again.
        if (stopped || refused) return;
        unreachable();
        // A closed socket is already reconnecting on its own.
        if (ws.readyState === 1) ws.reconnect();
      });
  };
  // TinyBase closes the socket for good if it fails while the synchronizer is being created, so
  // create it only once the socket is open (the server may be down at first).
  let creating = false;
  const ensureSynchronizer = () => {
    if (synchronizer || creating || stopped || ws.readyState !== 1) return;
    creating = true;
    // Every message from the server may carry other devices' changes: check the tree once they settle.
    createWsSynchronizer(store, ws as unknown as WebSocket, 5, undefined, () => !stopped && repair.schedule())
      .then(async (s) => {
        if (stopped) return s.destroy();
        synchronizer = s;
        await s.startSync();
        if (ws.readyState === 1) onConnected();
      })
      .catch(() => {
        if (stopped) return;
        unreachable();
        ws.reconnect();
      })
      .finally(() => {
        creating = false;
      });
  };
  ws.addEventListener('open', () => (synchronizer ? onConnected() : ensureSynchronizer()));
  ws.addEventListener('error', unreachable);
  ws.addEventListener('close', (e: { code?: number }) => {
    if (stopped) return;
    if (e.code === 1008) {
      refused = true;
      setSyncStatus('refused', 'The server refused this user name or access key.');
    } else {
      unreachable();
    }
  });

  ensureSynchronizer(); // in case it is already open

  return () => {
    stopped = true;
    clearTimeout(timer);
    repair.stop();
    images?.stop();
    synchronizer?.destroy();
    ws.close();
    setSyncStatus('off');
  };
}
