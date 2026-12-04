import React from 'react';
import { View } from 'react-native';
import { useTheme } from './theme';

export const SYNC_LABEL: Record<string, string> = {
  off: 'Sync off – notes stay on this device',
  connecting: 'Connecting…',
  syncing: 'Connected – syncing…',
  synced: 'Connected – up to date',
  offline: 'Offline – will sync when the server is reachable',
  refused: 'Access refused',
  error: 'Sync settings need fixing',
};

const COLOR: Record<string, 'syncOff' | 'syncSynced' | 'syncRefused'> = {
  off: 'syncOff',
  // Green only while actually connected; grey until then (and while offline).
  connecting: 'syncOff',
  syncing: 'syncSynced',
  synced: 'syncSynced',
  offline: 'syncOff',
  refused: 'syncRefused',
  error: 'syncRefused',
};

export function SyncDot({ status }: { status: string }) {
  const t = useTheme();
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t[COLOR[status] ?? 'syncOff'] }} />;
}
