/**
 * Sync with a self-hosted notes server (see server/). The server keeps a merged copy per user;
 * devices stay fully usable offline and catch up whenever they reconnect.
 */
import ReconnectingWebSocket from 'reconnecting-websocket';
import { createWsSynchronizer } from 'tinybase/synchronizers/synchronizer-ws-client';
import { deleteSpaceForever, liveSpaceIds, repairTree } from './model';
import { localStore, setSyncStatus } from './local';
import { store } from './store';

export type SyncConfig = { server: string; user: string; key: string };

export function getSyncConfig(): SyncConfig | null {
  const server = String(localStore.getValue('syncServer') ?? '').trim();
  const user = String(localStore.getValue('syncUser') ?? '').trim().toLowerCase();
  const key = String(localStore.getValue('syncKey') ?? '').trim();
  return server && user && key ? { server, user, key } : null;
}

/** "notes.example.com" / "https://notes.example.com/" → "wss://notes.example.com" */
export function toWsBase(server: string): string {
  let s = server.trim().replace(/\/+$/, '');
  if (!/^[a-z]+:\/\//i.test(s)) s = `https://${s}`;
  return s.replace(/^http/i, 'ws');
}

export function syncUrl(c: SyncConfig) {
  return `${toWsBase(c.server)}/u/${encodeURIComponent(c.user)}?key=${encodeURIComponent(c.key)}`;
}

/**
 * A fresh device seeds a welcome space. When it first connects to an account that already has
 * notes, that untouched welcome space is removed so it doesn't show up on every device.
 */
function dropPristineSeed(wasPristine: boolean) {
  const seedSpaceId = String(localStore.getValue('seedSpaceId') ?? '');
  if (!wasPristine || !seedSpaceId) return;
  const others = liveSpaceIds().filter((id) => id !== seedSpaceId);
  if (others.length > 0) deleteSpaceForever(seedSpaceId);
}

export async function startSync(c: SyncConfig): Promise<() => void> {
  setSyncStatus('connecting');
  const wasPristine = !!localStore.getValue('pristine');

  const ws = new ReconnectingWebSocket(syncUrl(c), [], {
    minReconnectionDelay: 1000,
    maxReconnectionDelay: 30000,
  });
  const synchronizer = await createWsSynchronizer(store, ws as unknown as WebSocket, 5);
  let refused = false;
  let first = true;
  let stopped = false;

  // Exchange everything after each (re)connect so edits made offline go both ways.
  const onConnected = () => {
    if (stopped) return;
    refused = false;
    setSyncStatus('connecting');
    synchronizer
      .load()
      .then(() => synchronizer.save())
      .then(() => {
        if (refused || stopped) return;
        // Other devices' changes are merged in now: fix what the merge broke (e.g. a sub-page left without owner).
        repairTree();
        if (first) {
          first = false;
          dropPristineSeed(wasPristine);
        }
        setSyncStatus('synced');
      })
      .catch(() => {});
  };
  ws.addEventListener('open', onConnected);
  ws.addEventListener('close', (e: { code?: number }) => {
    if (stopped) return;
    if (e.code === 1008) {
      refused = true;
      setSyncStatus('refused', 'The server refused this user name or access key.');
    } else if (!refused) {
      setSyncStatus('offline');
    }
  });

  await synchronizer.startSync();
  // The socket may already have opened before the listener was attached.
  if (ws.readyState === 1) onConnected();

  return () => {
    stopped = true;
    synchronizer.destroy();
    ws.close();
    setSyncStatus('off');
  };
}
