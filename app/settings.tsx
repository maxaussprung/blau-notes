import Constants from 'expo-constants';
import React, { useRef, useState } from 'react';
import { Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useValue } from 'tinybase/ui-react';
import { APP_NAME } from '@/config';
import { LOCAL, localStore, STATUS } from '@/data/local';
import { normalizeServer, USER_NAME } from '@/data/sync';
import { currentNotebookName } from '@/data/notebooks';
import { BackupSection } from '@/ui/BackupSection';
import { StorageSection } from '@/ui/StorageSection';
import { WebStorageNotice } from '@/ui/WebStorageNotice';
import { Header } from '@/ui/Header';
import { isDesktopApp } from '@/lib/openUrl';
import { comboText } from '@/lib/shortcuts';
import { checkForUpdate } from '@/lib/updater';
import { KeyboardIcon, useIconScale } from '@/ui/icons';
import { Button, Row } from '@/ui/primitives';
import { useShell } from '@/ui/shell';
import { SyncDot, SYNC_LABEL } from '@/ui/SyncStatus';
import { useTheme } from '@/ui/theme';

function defaultServer(): string {
  // When the web app is served by your notes server, that server is the obvious default.
  if (Platform.OS === 'web' && typeof location !== 'undefined' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) {
    return location.origin;
  }
  return '';
}

export default function SettingsScreen() {
  const t = useTheme();
  const iconK = useIconScale();
  const { openShortcuts } = useShell();
  const savedServer = String(useValue('syncServer', LOCAL) ?? '');
  const savedUser = String(useValue('syncUser', LOCAL) ?? '');
  const savedKey = String(useValue('syncKey', LOCAL) ?? '');
  const status = String(useValue('status', STATUS) ?? 'off');
  const detail = String(useValue('detail', STATUS) ?? '');

  const [server, setServer] = useState(savedServer || defaultServer());
  const [user, setUser] = useState(savedUser);
  const [key, setKey] = useState(savedKey);
  const [errors, setErrors] = useState<{ server?: string; user?: string; key?: string }>({});
  const serverRef = useRef<any>(null);
  const userRef = useRef<any>(null);
  const keyRef = useRef<any>(null);
  // Reset the fields when the saved settings change (connect/disconnect, sync) – during render, not in an effect.
  const savedKeyTriple = `${savedServer}\n${savedUser}\n${savedKey}`;
  const [lastSaved, setLastSaved] = useState(savedKeyTriple);
  if (lastSaved !== savedKeyTriple) {
    setLastSaved(savedKeyTriple);
    setServer(savedServer || defaultServer());
    setUser(savedUser);
    setKey(savedKey);
    setErrors({});
  }

  const connected = !!(savedServer && savedUser && savedKey);
  const dirty = server !== savedServer || user !== savedUser || key !== savedKey;

  const input = {
    color: t.text,
    borderWidth: 1,
    borderColor: t.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    backgroundColor: t.bg,
  } as const;
  const connect = () => {
    const n = normalizeServer(server);
    const u = user.trim().toLowerCase();
    const k = key.trim();
    const next = {
      server: 'error' in n ? n.error : undefined,
      user: !u
        ? 'Enter your user name.'
        : USER_NAME.test(u)
          ? undefined
          : 'Use 1–32 letters, digits, “-” or “_”, starting with a letter or digit.',
      key: k ? undefined : 'Enter the access key for this user.',
    };
    setErrors(next);
    const invalid = (['server', 'user', 'key'] as const).find((f) => next[f]);
    if (invalid) ({ server: serverRef, user: userRef, key: keyRef })[invalid].current?.focus(); // land on the first problem
    if (invalid || !('url' in n)) return;
    setServer(n.url);
    setUser(u);
    setKey(k);
    localStore.setValues({ ...localStore.getValues(), syncServer: n.url, syncUser: u, syncKey: k });
  };
  const fieldError = (msg?: string) =>
    msg ? (
      <Text accessibilityLiveRegion="polite" style={{ color: t.danger, fontSize: 13, marginTop: 4 }}>
        {msg}
      </Text>
    ) : null;
  const errStyle = (msg?: string) => (msg ? { borderColor: t.danger } : null);

  const label = { color: t.muted, fontSize: 13, fontWeight: '600' as const, marginBottom: 4, marginTop: 12 };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Settings" />
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '700' }}>Settings</Text>
        <WebStorageNotice />

        <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', marginTop: 24 }}>Sync</Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4 }}>
          Connect to your notes server to keep this device in sync with your others. Everything keeps working
          offline; changes are exchanged whenever the server is reachable. Set up for this notebook, “
          {currentNotebookName()}”: each notebook syncs on its own.
        </Text>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 }}>
          <SyncDot status={status} />
          <Text style={{ color: t.text, fontSize: 14 }}>{SYNC_LABEL[status] ?? status}</Text>
        </View>
        {!!detail && <Text style={{ color: t.danger, fontSize: 13, marginTop: 4 }}>{detail}</Text>}

        <Text style={label}>Server</Text>
        <TextInput
          value={server}
          onChangeText={(v) => {
            setServer(v);
            if (errors.server) setErrors({ ...errors, server: undefined });
          }}
          placeholder="notes.example.com"
          placeholderTextColor={t.faint}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Server"
          ref={serverRef}
          aria-invalid={!!errors.server}
          onSubmitEditing={connect}
          style={[input, errStyle(errors.server)]}
        />
        {fieldError(errors.server)}
        <Text style={label}>User name</Text>
        <TextInput
          value={user}
          onChangeText={(v) => {
            setUser(v);
            if (errors.user) setErrors({ ...errors, user: undefined });
          }}
          placeholder="alice"
          placeholderTextColor={t.faint}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="User name"
          ref={userRef}
          aria-invalid={!!errors.user}
          onSubmitEditing={connect}
          style={[input, errStyle(errors.user)]}
        />
        {fieldError(errors.user)}
        <Text style={label}>Access key</Text>
        <TextInput
          value={key}
          onChangeText={(v) => {
            setKey(v);
            if (errors.key) setErrors({ ...errors, key: undefined });
          }}
          placeholder="from: node index.mjs add-user <name>"
          placeholderTextColor={t.faint}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          accessibilityLabel="Access key"
          ref={keyRef}
          aria-invalid={!!errors.key}
          onSubmitEditing={connect}
          style={[input, errStyle(errors.key)]}
        />
        {fieldError(errors.key)}

        <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>
          {(!connected || dirty) && <Button label={connected ? 'Save & reconnect' : 'Connect'} kind="primary" onPress={connect} />}
          {connected && (
            <Button
              label="Disconnect"
              onPress={() => {
                localStore.delValue('syncServer');
                localStore.delValue('syncUser');
                localStore.delValue('syncKey');
              }}
            />
          )}
        </View>
        <Text style={{ color: t.muted, fontSize: 12, marginTop: 12 }}>
          Disconnecting keeps all notes on this device. The access key is stored only on this device.
        </Text>
        <BackupSection />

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
