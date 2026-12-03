import React, { useEffect } from 'react';
import { Text, View } from 'react-native';
import { APP_NAME } from '@/config';
import { dismissUpdate, installUpdate, useUpdateChecks, useUpdateState } from '@/lib/updater';
import { Button } from './primitives';
import { useTheme } from './theme';

/** Desktop app: a small card at the bottom right when an update is found, downloading, or after a manual check. */
export function UpdateBanner() {
  useUpdateChecks();
  const t = useTheme();
  const s = useUpdateState();

  // "You're up to date" goes away by itself.
  useEffect(() => {
    if (s.kind !== 'latest') return;
    const id = setTimeout(dismissUpdate, 4000);
    return () => clearTimeout(id);
  }, [s]);

  if (s.kind === 'idle') return null;

  let title: string;
  let detail: string | null = null;
  let actions: React.ReactNode = null;
  switch (s.kind) {
    case 'checking':
      title = 'Checking for updates…';
      break;
    case 'latest':
      title = 'You’re up to date';
      detail = `${APP_NAME} ${s.version} is the latest version.`;
      break;
    case 'available':
      title = `${APP_NAME} ${s.version} is available`;
      detail = 'Your notes are saved first; the app restarts with the new version.';
      actions = (
        <>
          <Button label="Later" onPress={dismissUpdate} />
          <Button label="Restart to update" kind="primary" onPress={() => void installUpdate()} />
        </>
      );
      break;
    case 'installing':
      title = `Updating to ${s.version}…`;
      detail = s.progress == null ? 'Downloading…' : s.progress >= 1 ? 'Installing…' : `Downloading… ${Math.round(s.progress * 100)}%`;
      break;
    case 'error':
      title = 'Update failed';
      detail = s.message;
      actions = <Button label="Close" onPress={dismissUpdate} />;
      break;
  }

  return (
    <View
      role="status"
      aria-live="polite"
      style={{
        position: 'absolute',
        right: 16,
        bottom: 16,
        maxWidth: 360,
        padding: 14,
        gap: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: t.border,
        backgroundColor: t.card,
        shadowColor: '#000',
        shadowOpacity: 0.12,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
      }}
    >
      <View style={{ gap: 2 }}>
        <Text style={{ color: s.kind === 'error' ? t.danger : t.text, fontSize: 14, fontWeight: '600' }}>{title}</Text>
        {!!detail && <Text style={{ color: t.muted, fontSize: 13 }}>{detail}</Text>}
      </View>
      {!!actions && <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8 }}>{actions}</View>}
    </View>
  );
}
