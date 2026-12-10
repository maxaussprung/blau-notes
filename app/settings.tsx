import Constants from 'expo-constants';
import React from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import { APP_NAME } from '@/config';
import { BackupSection } from '@/ui/BackupSection';
import { ProfileSection } from '@/ui/ProfileSection';
import { StorageSection } from '@/ui/StorageSection';
import { WebStorageNotice } from '@/ui/WebStorageNotice';
import { Header } from '@/ui/Header';
import { isDesktopApp } from '@/lib/openUrl';
import { comboText } from '@/lib/shortcuts';
import { checkForUpdate } from '@/lib/updater';
import { KeyboardIcon, useIconScale } from '@/ui/icons';
import { Button, Row } from '@/ui/primitives';
import { useOffersKeyboardShortcuts, useShell } from '@/ui/shell';
import { SyncSection } from '@/ui/SyncSection';
import { useTheme } from '@/ui/theme';

export default function SettingsScreen() {
  const t = useTheme();
  const iconK = useIconScale();
  const { openShortcuts } = useShell();
  const offersShortcuts = useOffersKeyboardShortcuts();
  return (
    <View style={{ flex: 1 }}>
      <Header title="Settings" />
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '700' }}>Settings</Text>
        <WebStorageNotice />

        <ProfileSection />
        <SyncSection />
        <BackupSection />

        {offersShortcuts && (
          <>
            <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', marginTop: 32 }}>Help</Text>
            <Row
              accessibilityRole="button"
              accessibilityLabel="Keyboard shortcuts & Markdown"
              onPress={openShortcuts}
              style={{ marginTop: 10, borderWidth: 1, borderColor: t.border, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, gap: 12 }}
            >
              <KeyboardIcon size={Math.round(18 * iconK)} color={t.muted} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }}>Keyboard shortcuts & Markdown</Text>
                <Text style={{ color: t.muted, fontSize: 13, marginTop: 2 }}>
                  What each key, Markdown shortcut and /command does{Platform.OS === 'web' ? ` · ${comboText(['Mod', '/'])}` : ''}
                </Text>
              </View>
            </Row>
          </>
        )}

        <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', marginTop: 32 }}>About</Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4 }}>
          {APP_NAME} {Constants.expoConfig?.version ?? ''} – Note + tit: small and colourful, like the blue tit.
          Only what you need to take notes.
        </Text>
        {/* Desktop app: the same check as the menu's Check for Updates… (Windows has no menu). The result shows in the update card. */}
        {isDesktopApp && (
          <View style={{ flexDirection: 'row', marginTop: 12 }}>
            <Button label="Check for updates" onPress={() => void checkForUpdate(true)} />
          </View>
        )}

        <StorageSection />
      </ScrollView>
    </View>
  );
}
