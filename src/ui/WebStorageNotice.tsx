/**
 * The web app only (not the desktop app, not the phone app): the notes live in this browser's storage, which the
 * browser may delete. Settings shows it calmly and always; the sidebar once, until it is dismissed (per device).
 */
import { usePathname } from 'expo-router';
import React from 'react';
import { Platform, Text, View } from 'react-native';
import { useValue } from 'tinybase/ui-react';
import { DEVICE, deviceStore } from '@/data/local';
import { isDesktopApp } from '@/lib/openUrl';
import { CloseIcon } from './icons';
import { IconButton } from './primitives';
import { useTheme } from './theme';

const WEB_STORAGE_TEXT =
  'Your notes are only stored in this browser. Clearing browser data – or, in Safari, not opening Notit for 7 days – deletes them. Turn on sync or make backups.';

const isWebApp = Platform.OS === 'web' && !isDesktopApp;

/** Settings: always there on the web app. */
export function WebStorageNotice() {
  const t = useTheme();
  if (!isWebApp) return null;
  return (
    <View
      role="note"
      style={{ marginTop: 16, borderWidth: 1, borderColor: t.border, backgroundColor: t.codeBg, borderRadius: 10, padding: 12 }}
    >
      <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>{WEB_STORAGE_TEXT}</Text>
    </View>
  );
}

/** Sidebar: the same words once, with a close button; gone for good on this device once closed (and on Settings, which says it). */
export function WebStorageHint() {
  const t = useTheme();
  const dismissed = !!useValue('webStorageHintDismissed', DEVICE);
  const onSettings = usePathname() === '/settings';
  if (!isWebApp || dismissed || onSettings) return null;
  return (
    <View
      role="note"
      aria-label="Where your notes are stored"
      style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 4, margin: 8, marginBottom: 0, padding: 10, paddingRight: 4, borderRadius: 8, backgroundColor: t.bg, borderWidth: 1, borderColor: t.border }}
    >
      <Text style={{ color: t.muted, fontSize: 12, lineHeight: 17, flex: 1 }}>{WEB_STORAGE_TEXT}</Text>
      <IconButton
        icon={<CloseIcon size={14} color={t.muted} />}
        title="Dismiss"
        target={28}
        onPress={() => deviceStore.setValue('webStorageHintDismissed', true)}
      />
    </View>
  );
}
