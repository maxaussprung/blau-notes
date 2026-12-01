import Constants from 'expo-constants';
import React, { useEffect, useState } from 'react';
import { Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useValue } from 'tinybase/ui-react';
import { APP_NAME } from '@/config';
import { LOCAL, localStore, STATUS } from '@/data/local';
import { BackupSection } from '@/ui/BackupSection';
import { Header } from '@/ui/Header';
import { Button } from '@/ui/primitives';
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
  const savedServer = String(useValue('syncServer', LOCAL) ?? '');
  const savedUser = String(useValue('syncUser', LOCAL) ?? '');
  const savedKey = String(useValue('syncKey', LOCAL) ?? '');
  const status = String(useValue('status', STATUS) ?? 'off');
  const detail = String(useValue('detail', STATUS) ?? '');

  const [server, setServer] = useState(savedServer || defaultServer());
  const [user, setUser] = useState(savedUser);
  const [key, setKey] = useState(savedKey);
  useEffect(() => {
    setServer(savedServer || defaultServer());
    setUser(savedUser);
    setKey(savedKey);
  }, [savedServer, savedUser, savedKey]);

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
  const label = { color: t.muted, fontSize: 13, fontWeight: '600' as const, marginBottom: 4, marginTop: 12 };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Settings" />
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 60, maxWidth: 560, width: '100%', alignSelf: 'center' }}>
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '700' }}>Settings</Text>

        <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', marginTop: 24 }}>Sync</Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4 }}>
          Connect to your notes server to keep this device in sync with your others. Everything keeps working
          offline; changes are exchanged whenever the server is reachable.
        </Text>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 }}>
          <SyncDot status={status} />
          <Text style={{ color: t.text, fontSize: 14 }}>{SYNC_LABEL[status] ?? status}</Text>
        </View>
        {!!detail && <Text style={{ color: t.danger, fontSize: 13, marginTop: 4 }}>{detail}</Text>}

        <Text style={label}>Server</Text>
        <TextInput
          value={server}
          onChangeText={setServer}
          placeholder="notes.example.com"
          placeholderTextColor={t.faint}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={input}
        />
        <Text style={label}>User name</Text>
        <TextInput
          value={user}
          onChangeText={setUser}
          placeholder="alice"
          placeholderTextColor={t.faint}
          autoCapitalize="none"
          autoCorrect={false}
          style={input}
        />
        <Text style={label}>Access key</Text>
        <TextInput
          value={key}
          onChangeText={setKey}
          placeholder="from: node index.mjs add-user <name>"
          placeholderTextColor={t.faint}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          style={input}
        />

        <View style={{ flexDirection: 'row', gap: 8, marginTop: 16 }}>
          <Button
            label={connected ? (dirty ? 'Save & reconnect' : 'Connected') : 'Connect'}
            kind="primary"
            onPress={() =>
              localStore.setValues({
                ...localStore.getValues(),
                syncServer: server.trim(),
                syncUser: user.trim().toLowerCase(),
                syncKey: key.trim(),
              })
            }
          />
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

        <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', marginTop: 32 }}>About</Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4 }}>
          {APP_NAME} {Constants.expoConfig?.version ?? ''} – small and colourful, like the Blaumeise it is named after.
          Only what you need to take notes.
        </Text>
      </ScrollView>
    </View>
  );
}
