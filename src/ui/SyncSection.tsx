/**
 * Settings → Sync: one sync account per device (src/data/sync.ts, src/data/syncSettings.ts).
 *
 * Off: "Turn on sync" → the server (the official one, or "My own server…" with its address) → "Create sync key" (the
 * 24 words and their QR code, "I saved my sync key" needed to go on) or "I have a sync key" (the words typed or
 * pasted; mistakes are said under the field). On: the server, the space used, "Sync this notebook" for the open
 * notebook, "Show sync key" (after a question), "Turn off sync on this device" and "Delete everything on the server"
 * (typing "delete" first).
 */
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useCell, useValue } from 'tinybase/ui-react';
import { OFFICIAL_SYNC_SERVER } from '@/config';
import { DEVICE } from '@/data/local';
import { currentNotebookId, currentNotebookName, NOTEBOOKS } from '@/data/notebooks';
import { checkSyncServer, deleteEverything, setNotebookSync, syncUsage, turnOffSync, turnOnSync } from '@/data/sync';
import {
  chosenServer, deleteWordTyped, DELETE_WORD, deviceSync, formatUsage, isNotebookSynced, serverLabel, type ServerChoice,
} from '@/data/syncSettings';
import { createSyncKey, parseSyncKey } from '@/lib/syncKey';
import { CheckBox } from './CheckBox';
import { ConfirmDialog, type Confirm } from './ConfirmDialog';
import { Button, radioKeys, spaceKey } from './primitives';
import { PromptDialog } from './PromptDialog';
import { SyncKeyCard } from './SyncKeyCard';
import { SyncStateIcon, useNotebookSyncState } from './SyncStatus';
import { useTheme } from './theme';
import { Toggle } from './Toggle';

type Step = 'off' | 'server' | 'create' | 'enter';

/** When the web app is served by a notes server (not this computer), that server is the obvious own server. */
function servedFrom(): string {
  if (Platform.OS === 'web' && typeof location !== 'undefined' && !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
    return location.origin;
  }
  return '';
}

export function SyncSection() {
  const t = useTheme();
  // Re-render when the account changes (also from another window).
  useValue('syncServer', DEVICE);
  useValue('syncKey', DEVICE);
  const account = deviceSync();
  return (
    <View>
      <Text style={{ color: t.text, fontSize: 18, fontWeight: '600', marginTop: 24 }} role="heading" aria-level={2}>
        Sync
      </Text>
      {account ? <SyncOn server={account.server} words={account.key} /> : <SyncSetup />}
    </View>
  );
}

// ---------- turning it on ----------

function SyncSetup() {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const narrow = width < 600;
  const [step, setStep] = useState<Step>('off');
  const [choice, setChoice] = useState<ServerChoice>('official');
  const [address, setAddress] = useState(servedFrom);
  const [server, setServer] = useState('');
  const [words, setWords] = useState('');
  const [typed, setTyped] = useState('');
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const addressRef = useRef<any>(null);
  const typedRef = useRef<any>(null);

  const go = (next: Step) => {
    setProblem('');
    setStep(next);
  };
  const pickServer = async (next: 'create' | 'enter') => {
    if (busy) return;
    const s = chosenServer(choice, address);
    if ('error' in s) {
      setProblem(s.error);
      addressRef.current?.focus?.();
      return;
    }
    // No words before the server is known to be there (and, for a new key, to take one).
    setBusy(true);
    setProblem('');
    const p = await checkSyncServer(s.url, next === 'create');
    setBusy(false);
    if (p) {
      setProblem(p);
      return;
    }
    setServer(s.url);
    if (next === 'create') {
      setWords(createSyncKey());
      setSaved(false);
    } else setTyped('');
    go(next);
  };
  const finish = async (key: string, create: boolean) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    const p = await turnOnSync(server, key, create);
    setBusy(false);
    if (p) setProblem(p);
    // Done: the section shows sync as on (the settings changed).
  };

  const intro = (
    <Text style={{ color: t.muted, fontSize: 14, marginTop: 4, lineHeight: 20 }}>
      Keep your notebooks in sync across your devices. Everything is encrypted on this device before it leaves – the
      server can’t read your notes. Notit works fully without it.
    </Text>
  );
  const error = problem ? (
    <Text role="alert" accessibilityLiveRegion="polite" style={{ color: t.danger, fontSize: 13, marginTop: 6 }}>
      {problem}
    </Text>
  ) : null;

  if (step === 'off') {
    return (
      <View>
        {intro}
        <View style={{ flexDirection: 'row', marginTop: 14 }}>
          <Button label="Turn on sync" kind="primary" onPress={() => go('server')} />
        </View>
      </View>
    );
  }

  if (step === 'server') {
    const options: [ServerChoice, string, string][] = [
      ['official', 'Official Notit server (1 GB free)', OFFICIAL_SYNC_SERVER.replace(/^https?:\/\//, '')],
      ['own', 'My own server…', 'A Notit sync server you run yourself'],
    ];
    return (
      <View>
        {intro}
        <Text style={label(t)}>Server</Text>
        <View role="radiogroup" aria-label="Server" style={{ gap: 6 }}>
          {options.map(([value, title, sub], i) => (
            <Radio
              key={value}
              checked={choice === value}
              title={title}
              sub={sub}
              onPress={() => {
                setChoice(value);
                setProblem('');
              }}
              onKeyDown={radioKeys(i, options.length, (n) => setChoice(options[n][0]))}
            />
          ))}
        </View>
        {choice === 'own' && (
          <>
            <Text style={label(t)}>Server address</Text>
            <TextInput
              ref={addressRef}
              value={address}
              onChangeText={(v) => {
                setAddress(v);
                setProblem('');
              }}
              placeholder="notes.example.com"
              placeholderTextColor={t.faint}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              accessibilityLabel="Server address"
              aria-invalid={!!problem}
              autoFocus={Platform.OS === 'web'}
              style={input(t, !!problem)}
            />
          </>
        )}
        {error}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
          <Button label="Create sync key" kind="primary" onPress={() => void pickServer('create')} />
          <Button label="I have a sync key" onPress={() => void pickServer('enter')} />
          {busy && <ActivityIndicator accessibilityLabel="Checking the server" color={t.muted} />}
          <Button label="Cancel" onPress={() => go('off')} />
        </View>
      </View>
    );
  }

  if (step === 'create') {
    return (
      <View style={{ gap: 12, marginTop: 8 }}>
        <Text role="heading" aria-level={3} style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>
          Your sync key
        </Text>
        <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>
          Save these 24 words. They are the only way to your synced notes on a new device – nobody can reset them.
        </Text>
        <SyncKeyCard words={words} narrow={narrow} />
        <Pressable
          role="checkbox"
          aria-checked={saved}
          onPress={() => {
            setSaved(!saved);
            setProblem('');
          }}
          {...spaceKey(() => setSaved(!saved))}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, alignSelf: 'flex-start' }}
        >
          <CheckBox checked={saved} color={t.accent} ring={t.faint} mark={t.onAccent} />
          <Text style={{ color: t.text, fontSize: 15 }}>I saved my sync key</Text>
        </Pressable>
        {error}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <Button
            label={busy ? 'Connecting…' : 'Continue'}
            kind="primary"
            onPress={() => (saved ? void finish(words, true) : setProblem('Save the words first, then tick “I saved my sync key”.'))}
          />
          <Button label="Back" onPress={() => go('server')} />
          {busy && <ActivityIndicator color={t.muted} />}
        </View>
      </View>
    );
  }

  // step === 'enter'
  const submit = () => {
    const parsed = parseSyncKey(typed);
    if ('error' in parsed) {
      setProblem(parsed.error);
      typedRef.current?.focus?.();
      return;
    }
    void finish(parsed.words, false);
  };
  return (
    <View style={{ gap: 8, marginTop: 8 }}>
      <Text role="heading" aria-level={3} style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>
        Enter your sync key
      </Text>
      <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>
        The 24 words from your other device, in order. Spaces, line breaks and numbers don’t matter; the first four
        letters of each word are enough.
      </Text>
      {/* TODO(phone app, parked): scan the QR code with the camera once expo-camera is part of the app. */}
      <TextInput
        ref={typedRef}
        value={typed}
        onChangeText={(v) => {
          setTyped(v);
          setProblem('');
        }}
        multiline
        numberOfLines={4}
        placeholder="word word word …"
        placeholderTextColor={t.faint}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        accessibilityLabel="Sync key"
        aria-invalid={!!problem}
        autoFocus={Platform.OS === 'web'}
        style={[input(t, !!problem), { minHeight: 96, textAlignVertical: 'top' }]}
      />
      {error}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 6 }}>
        <Button label={busy ? 'Connecting…' : 'Continue'} kind="primary" onPress={submit} />
        <Button label="Back" onPress={() => go('server')} />
        {busy && <ActivityIndicator color={t.muted} />}
      </View>
    </View>
  );
}

function Radio({ checked, title, sub, onPress, onKeyDown }: { checked: boolean; title: string; sub: string; onPress: () => void; onKeyDown: (e: any) => void }) {
  const t = useTheme();
  return (
    <Pressable
      role="radio"
      aria-checked={checked}
      aria-label={title}
      tabIndex={checked ? 0 : -1}
      onPress={onPress}
      {...spaceKey(onPress, onKeyDown)}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderWidth: 1,
        borderColor: checked ? t.accent : t.border,
        backgroundColor: checked ? t.accentSoft : 'transparent',
        borderRadius: 10,
        paddingHorizontal: 14,
        paddingVertical: 10,
      }}
    >
      <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: checked ? t.accent : t.faint, alignItems: 'center', justifyContent: 'center' }}>
        {checked && <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.accent }} />}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: t.text, fontSize: 15, fontWeight: '500' }}>{title}</Text>
        <Text style={{ color: t.muted, fontSize: 13, marginTop: 1 }}>{sub}</Text>
      </View>
    </Pressable>
  );
}

// ---------- on ----------

function SyncOn({ server, words }: { server: string; words: string }) {
  const t = useTheme();
  const { width } = useWindowDimensions();
  const narrow = width < 600;
  const [usage, setUsage] = useState<{ used: number; quota: number } | { error: string } | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [problem, setProblem] = useState('');
  const id = currentNotebookId();
  useCell(NOTEBOOKS, id, 'sync', DEVICE);
  const synced = isNotebookSynced(id);
  const { state, label: stateLabel, detail } = useNotebookSyncState(id);
  // The space used, again whenever this notebook's sync state settles.
  useEffect(() => {
    let live = true;
    if (state === 'syncing') return;
    void syncUsage().then((u) => live && setUsage(u));
    return () => {
      live = false;
    };
  }, [server, words, state]);

  const name = currentNotebookName();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: t.muted, fontSize: 14, marginTop: 4, lineHeight: 20 }}>
        Sync is on for this device. Choose for each notebook whether it syncs.
      </Text>

      <View style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, marginTop: 10 }}>
        <Line label="Server" value={serverLabel(server)} />
        <Line
          label="Storage"
          value={!usage ? 'Checking…' : 'error' in usage ? usage.error : formatUsage(usage.used, usage.quota)}
          last
        />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14 }}>
        <Toggle
          wide
          value={synced}
          accessibilityLabel={`Sync this notebook (“${name}”)`}
          label={
            // The notebook's state sits right after its name, on the same line (wraps under it when narrow).
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 10, rowGap: 2, flexShrink: 1 }}>
              <Text style={{ color: t.text, fontSize: 15 }}>
                Sync this notebook <Text style={{ color: t.muted, fontSize: 13 }}>“{name}”</Text>
              </Text>
              {synced && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <SyncStateIcon state={state} size={16} />
                  <Text style={{ color: t.muted, fontSize: 13 }}>{stateLabel}</Text>
                </View>
              )}
            </View>
          }
          onValueChange={(on) => {
            setProblem('');
            void setNotebookSync(id, on).then((p) => p && setProblem(p));
          }}
        />
      </View>
      {!!(detail || problem) && (
        <Text role="alert" style={{ color: state === 'offline' && !problem ? t.muted : t.danger, fontSize: 13, marginTop: 2 }}>
          {problem || detail}
        </Text>
      )}
      <Text style={{ color: t.muted, fontSize: 13, marginTop: 4 }}>
        Other notebooks: in the notebook menu at the top of the sidebar. To get a notebook from another device, use New
        notebook… → From sync.
      </Text>

      {showKey ? (
        <View style={{ gap: 10, marginTop: 14 }}>
          <Text style={{ color: t.text, fontSize: 14, lineHeight: 20 }}>
            Your sync key. Anyone with these words can read your synced notes.
          </Text>
          <SyncKeyCard words={words} narrow={narrow} />
          <View style={{ flexDirection: 'row' }}>
            <Button label="Hide sync key" onPress={() => setShowKey(false)} />
          </View>
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
        {!showKey && (
          <Button
            label="Show sync key"
            onPress={() =>
              setConfirm({
                title: 'Show your sync key?',
                message: 'Anyone who sees the 24 words can read your synced notes. Make sure nobody is looking at your screen.',
                confirmLabel: 'Show sync key',
                kind: 'primary',
                onConfirm: () => setShowKey(true),
              })
            }
          />
        )}
        <Button
          label="Turn off sync on this device"
          onPress={() =>
            setConfirm({
              title: 'Turn off sync on this device?',
              message:
                'All notebooks stay on this device as they are; they just stop syncing. Your other devices and the server keep their copy. To turn it on again you need your sync key.',
              confirmLabel: 'Turn off sync',
              onConfirm: turnOffSync,
            })
          }
        />
      </View>

      <Text style={{ color: t.text, fontSize: 15, fontWeight: '600', marginTop: 24 }}>Delete from the server</Text>
      <Text style={{ color: t.muted, fontSize: 13, marginTop: 2, lineHeight: 19 }}>
        Deletes every synced notebook and image of this sync key from the server, for good. The notes on your devices stay.
      </Text>
      <View style={{ flexDirection: 'row', marginTop: 8 }}>
        <Button label="Delete everything on the server…" kind="danger" onPress={() => setDeleting(true)} />
      </View>

      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} />
      <PromptDialog
        visible={deleting}
        title="Delete everything on the server?"
        hint={`All synced notebooks and images of this sync key are deleted from ${serverLabel(server)} for good, and sync turns off here. The notes on your devices stay.`}
        label={`Type “${DELETE_WORD}” to confirm`}
        confirmLabel="Delete everything"
        danger
        onSubmit={async (value) => (deleteWordTyped(value) ? deleteEverything() : `Type “${DELETE_WORD}” to confirm.`)}
        onClose={() => setDeleting(false)}
      />
    </View>
  );
}

function Line({ label: name, value, last }: { label: string; value: string; last?: boolean }) {
  const t = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: t.border,
      }}
    >
      <Text style={{ color: t.muted, fontSize: 14, width: 70 }}>{name}</Text>
      <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>{value}</Text>
    </View>
  );
}

const label = (t: ReturnType<typeof useTheme>) => ({ color: t.muted, fontSize: 13, fontWeight: '600' as const, marginBottom: 6, marginTop: 14 });
const input = (t: ReturnType<typeof useTheme>, invalid: boolean) =>
  ({
    color: t.text,
    borderWidth: 1,
    borderColor: invalid ? t.danger : t.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    backgroundColor: t.bg,
  }) as const;
