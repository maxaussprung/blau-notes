/**
 * "New notebook…": an empty notebook (a name, then it opens with one space named after it) or one from sync – the
 * sync account's notebooks that aren't on this device yet; picking one downloads it (progress shown) and opens it.
 */
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, Text, TextInput, View } from 'react-native';
import { useValue } from 'tinybase/ui-react';
import { DEVICE } from '@/data/local';
import { createNotebook, switchNotebook } from '@/data/notebookActions';
import { downloadNotebook, notebooksToDownload } from '@/data/sync';
import { deviceSync } from '@/data/syncSettings';
import { CloudDownloadIcon, NotebookIcon } from './icons';
import { Button, DialogFrame, inputText, radioKeys, Row, spaceKey } from './primitives';
import { useTheme } from './theme';

type Mode = 'empty' | 'sync';
type Remote = { id: string; name: string };
type Load = { list: Remote[] } | { error: string } | null;

export function NewNotebookDialog({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  useValue('syncKey', DEVICE);
  const syncOn = !!deviceSync();
  const [mode, setMode] = useState<Mode>('empty');
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [remote, setRemote] = useState<Load>(null);
  const [downloading, setDownloading] = useState<{ name: string; progress: number } | null>(null);

  // Opening (again) starts afresh.
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (visible) {
      setMode('empty');
      setName('');
      setProblem('');
      setRemote(null);
      setDownloading(null);
    }
  }

  // "From sync": the account's notebooks that aren't here, asked once per opening.
  useEffect(() => {
    if (!visible || mode !== 'sync' || !syncOn || remote) return;
    let live = true;
    void notebooksToDownload().then((r) => live && setRemote(Array.isArray(r) ? { list: r } : r));
    return () => {
      live = false;
    };
  }, [visible, mode, syncOn, remote]);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const p = await createNotebook(name);
      if (p) setProblem(p);
    } finally {
      setBusy(false);
    }
  };
  const download = async (nb: Remote) => {
    if (downloading) return;
    setProblem('');
    setDownloading({ name: nb.name, progress: 0 });
    const res = await downloadNotebook(nb, (progress) => setDownloading({ name: nb.name, progress }));
    if ('error' in res) {
      setDownloading(null);
      setProblem(res.error);
      setRemote(null); // ask again
      return;
    }
    await switchNotebook(res.id); // loads the app again in it
  };

  const modes: [Mode, string][] = [
    ['empty', 'Empty notebook'],
    ['sync', 'From sync'],
  ];
  const close = () => {
    if (!downloading) onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={close}>
      <DialogFrame onClose={close} label="New notebook" cardStyle={{ maxWidth: 420, padding: 18, gap: 12 }}>
        <Text style={{ color: t.text, fontSize: 18, fontWeight: '600' }} accessibilityRole="header">
          New notebook
        </Text>
        <View role="radiogroup" aria-label="Start with" style={{ flexDirection: 'row', gap: 6 }}>
          {modes.map(([value, title], i) => {
            const checked = mode === value;
            const pick = () => {
              if (downloading) return;
              setMode(value);
              setProblem('');
            };
            return (
              <Pressable
                key={value}
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                onPress={pick}
                {...spaceKey(pick, radioKeys(i, modes.length, (n) => setMode(modes[n][0])))}
                style={{
                  flex: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                  minHeight: 40,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: checked ? t.accent : t.border,
                  backgroundColor: checked ? t.accentSoft : 'transparent',
                }}
              >
                {value === 'empty' ? <NotebookIcon size={16} color={checked ? t.accent : t.muted} /> : <CloudDownloadIcon size={16} color={checked ? t.accent : t.muted} />}
                <Text style={{ color: checked ? t.text : t.muted, fontSize: 14, fontWeight: checked ? '600' : '400' }}>{title}</Text>
              </Pressable>
            );
          })}
        </View>

        {mode === 'empty' ? (
          <>
            <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>A separate set of spaces, kept on this device.</Text>
            <TextInput
              value={name}
              onChangeText={(v) => {
                setName(v);
                setProblem('');
              }}
              autoFocus
              accessibilityLabel="Name"
              placeholder="Name"
              placeholderTextColor={t.faint}
              aria-invalid={!!problem}
              onSubmitEditing={() => void create()}
              style={{
                color: t.text,
                borderWidth: 1,
                borderColor: problem ? t.danger : t.border,
                borderRadius: 8,
                paddingHorizontal: 12,
                paddingVertical: 10,
                fontSize: 15,
                ...inputText,
                backgroundColor: t.bg,
              }}
            />
          </>
        ) : !syncOn ? (
          <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>
            Turn on sync in Settings → Sync account to get notebooks from your other devices.
          </Text>
        ) : downloading ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 }} aria-live="polite">
            <ActivityIndicator color={t.muted} />
            <Text style={{ color: t.text, fontSize: 14, flexShrink: 1 }}>
              Downloading “{downloading.name}”… {Math.round(downloading.progress * 100)} %
            </Text>
          </View>
        ) : !remote ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 }}>
            <ActivityIndicator color={t.muted} />
            <Text style={{ color: t.muted, fontSize: 14 }}>Looking for your synced notebooks…</Text>
          </View>
        ) : 'error' in remote ? (
          <View style={{ gap: 8, alignItems: 'flex-start' }}>
            <Text style={{ color: t.danger, fontSize: 14, lineHeight: 20 }}>{remote.error}</Text>
            <Button label="Try again" onPress={() => setRemote(null)} />
          </View>
        ) : remote.list.length === 0 ? (
          <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20 }}>Every synced notebook is on this device already.</Text>
        ) : (
          <View role="group" aria-label="Synced notebooks" style={{ gap: 2 }}>
            <Text style={{ color: t.muted, fontSize: 14, lineHeight: 20, marginBottom: 4 }}>Pick a notebook to download to this device.</Text>
            {remote.list.map((nb) => (
              <Row key={nb.id} label={`Download ${nb.name}`} style={{ minHeight: 40 }} onPress={() => void download(nb)}>
                <NotebookIcon size={16} color={t.muted} />
                <Text numberOfLines={1} style={{ color: t.text, fontSize: 15, flex: 1 }}>
                  {nb.name}
                </Text>
                <CloudDownloadIcon size={16} color={t.muted} />
              </Row>
            ))}
          </View>
        )}

        {!!problem && (
          <Text accessibilityLiveRegion="polite" role="alert" style={{ color: t.danger, fontSize: 13 }}>
            {problem}
          </Text>
        )}
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
          {!downloading && <Button label="Cancel" onPress={onClose} />}
          {mode === 'empty' && <Button label={busy ? 'Working…' : 'Create'} kind="primary" onPress={() => void create()} />}
        </View>
      </DialogFrame>
    </Modal>
  );
}
