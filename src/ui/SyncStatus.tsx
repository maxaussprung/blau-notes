import React from 'react';
import { useCell, useValue } from 'tinybase/ui-react';
import { DEVICE, STATUS } from '@/data/local';
import { currentNotebookId, NOTEBOOKS } from '@/data/notebooks';
import { notebookState, SYNC_STATE_LABEL, type SyncState } from '@/data/syncSettings';
import { CloudAlertIcon, CloudCheckIcon, CloudIcon, CloudOffIcon, CloudSyncIcon } from './icons';
import { useTheme } from './theme';

/**
 * A notebook's sync state (src/data/syncSettings.ts), re-rendering when the device's settings, the notebook's row
 * or the open notebook's live status change. `detail`: the plain-language message of a failure ('' otherwise).
 */
export function useNotebookSyncState(id: string): { state: SyncState; label: string; detail: string } {
  // Read to re-render on change; the state itself is worked out from the stores.
  useValue('syncServer', DEVICE);
  useValue('syncKey', DEVICE);
  useCell(NOTEBOOKS, id, 'sync', DEVICE);
  const status = String(useValue('status', STATUS) ?? 'off');
  const kind = String(useValue('kind', STATUS) ?? '');
  const detail = String(useValue('detail', STATUS) ?? '');
  const state = notebookState(id, currentNotebookId(), status, kind);
  const failed = state === 'full' || state === 'error' || state === 'offline';
  return { state, label: SYNC_STATE_LABEL[state], detail: failed ? detail : '' };
}

/** The small, calm icon of a sync state: green when synced, amber for full, red only for errors. */
export function SyncStateIcon({ state, size }: { state: SyncState; size: number }) {
  const t = useTheme();
  switch (state) {
    case 'synced':
      return <CloudCheckIcon size={size} color={t.syncSynced} />;
    case 'syncing':
      return <CloudSyncIcon size={size} color={t.muted} />;
    case 'waiting':
      return <CloudIcon size={size} color={t.muted} />;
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
