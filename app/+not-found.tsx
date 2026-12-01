import { router, usePathname } from 'expo-router';
import React from 'react';
import { Text, View } from 'react-native';
import { Header } from '@/ui/Header';
import { Button } from '@/ui/primitives';
import { useTheme } from '@/ui/theme';

/** Any address the app doesn't know: shown inside the app shell, with a way back. */
export default function NotFoundScreen() {
  const t = useTheme();
  const path = usePathname();
  return (
    <View style={{ flex: 1 }}>
      <Header title="Not found" />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
        <Text style={{ fontSize: 40 }} accessibilityElementsHidden importantForAccessibility="no">
          🐦
        </Text>
        <Text style={{ color: t.text, fontSize: 20, fontWeight: '600', textAlign: 'center' }} accessibilityRole="header">
          Nothing here
        </Text>
        <Text style={{ color: t.muted, fontSize: 15, textAlign: 'center', maxWidth: 360 }}>
          There’s no page at “{path}”. It may have flown off – or the link is mistyped.
        </Text>
        <Button label="Go to my notes" kind="primary" onPress={() => router.replace('/')} />
      </View>
    </View>
  );
}
