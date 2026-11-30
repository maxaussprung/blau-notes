import React from 'react';
import { View } from 'react-native';

export const SYNC_LABEL: Record<string, string> = {
  off: 'Sync off – notes stay on this device',
  connecting: 'Syncing…',
  synced: 'Synced',
  offline: 'Offline – will sync when the server is reachable',
  refused: 'Access refused',
};

const COLORS: Record<string, string> = {
  off: '#a3a3a0',
  connecting: '#e0a526',
  synced: '#2e9d5b',
  offline: '#a3a3a0',
  refused: '#d44c47',
};

export function SyncDot({ status }: { status: string }) {
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS[status] ?? COLORS.off }} />;
}
