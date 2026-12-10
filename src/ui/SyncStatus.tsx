import React from 'react';
import { useRow, useValue } from 'tinybase/ui-react';
import { DEVICE, STATUS } from '@/data/local';
import { currentProfileId, PROFILES } from '@/data/profiles';
import { profileSync, syncState, SYNC_STATE_LABEL, type SyncState } from '@/data/syncSettings';
import { CloudAlertIcon, CloudCheckIcon, CloudOffIcon, CloudSyncIcon } from './icons';
import { useTheme } from './theme';

/**
 * The open profile's sync (src/data/syncSettings.ts): its settings (null when it doesn't sync) and state,
 * re-rendering when its row or the live status change. `detail`: the plain-language message of a failure.
 */
export function useSyncState(): { sync: ReturnType<typeof profileSync>; state: SyncState; label: string; detail: string } {
  useRow(PROFILES, currentProfileId(), DEVICE); // read to re-render when its sync settings change (also from another window)
  const status = String(useValue('status', STATUS) ?? 'off');
  const kind = String(useValue('kind', STATUS) ?? '');
  const detail = String(useValue('detail', STATUS) ?? '');
  const sync = profileSync();
  const state = syncState(!!sync, status, kind);
  const failed = state === 'full' || state === 'error' || state === 'offline';
  return { sync, state, label: SYNC_STATE_LABEL[state], detail: failed ? detail : '' };
}

/** The small, calm icon of a sync state: green when synced, amber for full, red only for errors. */
export function SyncStateIcon({ state, size }: { state: SyncState; size: number }) {
  const t = useTheme();
  switch (state) {
    case 'synced':
      return <CloudCheckIcon size={size} color={t.syncSynced} />;
    case 'syncing':
      return <CloudSyncIcon size={size} color={t.muted} />;
    case 'offline':
      return <CloudOffIcon size={size} color={t.muted} />;
    case 'full':
      return <CloudAlertIcon size={size} color={t.warning} />;
    case 'error':
      return <CloudAlertIcon size={size} color={t.syncRefused} />;
    default:
      return <CloudOffIcon size={size} color={t.faint} />;
  }
}
