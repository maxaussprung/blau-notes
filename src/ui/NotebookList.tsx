/**
 * Settings → Notebooks (under the sync account, always shown): every notebook of this device – the open one ticked –
 * with its actions: Open in new window (desktop app, not the open one), Rename, Delete (never the last one; a backup
 * first). While sync is on, each row also says its sync state and ends in its sync switch, and the account's
 * notebooks that aren't on this device follow, greyed, with Download and "Delete from the server". "New notebook…"
 * under the list.
 *
 * Each button does one thing. The switch is the server: on, the notebook is on the server and syncs on all devices;
 * off (after a question) removes it from the server, and every device keeps its copy, only on that device
 * (src/data/sync.ts setNotebookSync). The trash is this device: it deletes only the copy here – a synced notebook
 * stays on the server and shows as "Not on this device". On such a row, the only place it is left is the server, so
 * there the trash deletes it from the server.
 *
 * The notebook switcher's "Manage notebooks…" opens Settings and brings this list into view (showNotebookList()).
 */
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';
import { useTable, useValue } from 'tinybase/ui-react';
import { DEVICE, STATUS } from '@/data/local';
import { deleteNotebook, deleteQuestion, notebookPageCount } from '@/data/notebookActions';
import { currentNotebookId, listNotebooks, notebookName, NOTEBOOKS, renameNotebook, type Notebook } from '@/data/notebooks';
import { deleteOnServer, downloadNotebook, notebooksToDownload, renameOnServer, setNotebookSync } from '@/data/sync';
import { deviceSync, isNotebookSynced, notebookState, SYNC_STATE_LABEL } from '@/data/syncSettings';
import { canOpenWindows, openNotebookWindow } from '@/lib/notebookWindows';
import { ConfirmDialog, type Confirm } from './ConfirmDialog';
import { CheckIcon, CloudDownloadIcon, NotebookIcon, RenameIcon, TrashIcon, useIconScale, WindowIcon } from './icons';
import { NewNotebookDialog } from './NewNotebookDialog';
import { Button, IconButton, rowButtonWidth } from './primitives';
import { PromptDialog } from './PromptDialog';
import { SyncStateIcon } from './SyncStatus';
import { useShell } from './shell';
import { useTheme } from './theme';
import { Toggle } from './Toggle';

// ---------- "Manage notebooks…": bring the list into view ----------

let pendingShow = false;
const showListeners = new Set<() => void>();

/** Asks the list to scroll into view and take focus – now if it is shown, else as soon as it is. */
export function showNotebookList() {
  pendingShow = true;
  showListeners.forEach((l) => l());
}

const LIST_ID = 'notebook-list';

/** Scrolls the list into view and focuses its heading when asked (web; the phone app is parked). */
function useShowRequests(heading: React.RefObject<any>) {
  useEffect(() => {
    const run = () => {
      if (!pendingShow) return;
      pendingShow = false;
      if (Platform.OS !== 'web' || typeof document === 'undefined') return;
      // After the screen has laid out (it may have just opened).
      setTimeout(() => {
        document.getElementById(LIST_ID)?.scrollIntoView({ block: 'start' });
        heading.current?.focus?.();
      }, 50);
    };
    showListeners.add(run);
    run();
    return () => void showListeners.delete(run);
  }, [heading]);
}

// ---------- the list ----------

type Remote = { id: string; name: string };
type Load = { list: Remote[] } | { error: string } | null;
type Message = { text: string; error?: boolean } | null;

export function NotebookList() {
  const t = useTheme();
  const k = useIconScale();
  const { isWide } = useShell();
  useTable(NOTEBOOKS, DEVICE); // re-render when the list or a notebook's sync changes (also from another window)
  useValue('syncServer', DEVICE);
  useValue('syncKey', DEVICE);
  const status = String(useValue('status', STATUS) ?? 'off');
  const kind = String(useValue('kind', STATUS) ?? '');
  const detail = String(useValue('detail', STATUS) ?? '');
  const notebooks = listNotebooks();
  const current = currentNotebookId();
  const syncOn = !!deviceSync();
  const [remote, setRemote] = useState<Load>(null);
  const [asked, setAsked] = useState(0); // asking the server again
  const [downloading, setDownloading] = useState<{ id: string; progress: number } | null>(null);
  const [switching, setSwitching] = useState('');
  const [asking, setAsking] = useState<{ kind: 'new' } | { kind: 'rename'; notebook: Notebook } | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const headingRef = useRef<any>(null);
  const target = isWide ? 32 : 44; // touch needs a full 44pt target
  const buttonWidth = rowButtonWidth(isWide);
  const iconSize = Math.round(16 * Math.min(k, 1.5));

  useShowRequests(headingRef);

  // The account's notebooks that aren't here – whenever sync is on, again after a download or a deletion. (Turning
  // sync on or off shows another list: SyncSection mounts one in each branch.)
  useEffect(() => {
    if (!syncOn) return;
    let live = true;
    void notebooksToDownload().then((r) => live && setRemote(Array.isArray(r) ? { list: r } : r));
    return () => {
      live = false;
    };
  }, [syncOn, asked]);
  const askAgain = () => setAsked((n) => n + 1);

  const stateOf = (id: string) => notebookState(id, current, status, kind);

  // ---- actions ----

  /**
   * The trash: deletes this device's copy only (a backup first, never the last notebook). A synced notebook stays on
   * the server and on the other devices; here it shows as "Not on this device" again, ready to download.
   */
  const askDelete = async (nb: Notebook) => {
    setMessage(null);
    const pages = await notebookPageCount(nb.id);
    const synced = isNotebookSynced(nb.id);
    const remove = () => {
      setMessage({ text: `Saving a backup of “${nb.name}”…` });
      void deleteNotebook(nb.id).then(
        (res) => {
          if (!res.ok) return setMessage({ text: res.error, error: true });
          setMessage({
            text: synced
              ? `“${nb.name}” was deleted from this device and is still on the server. Its backup: ${res.backup}`
              : `“${nb.name}” was deleted. Its backup: ${res.backup}`,
          });
          if (synced) askAgain();
        },
        () => setMessage({ text: `“${nb.name}” couldn’t be deleted.`, error: true }),
      );
    };
    setConfirm({
      title: `Delete notebook “${nb.name}”?`,
      message: synced
        ? `${deleteQuestion(nb.name, pages)} It stays on the sync server and on your other devices, and you can download it here again.`
        : deleteQuestion(nb.name, pages),
      confirmLabel: 'Delete notebook',
      onConfirm: remove,
    });
  };

  /** Rename: done on this device; for a synced notebook, asks whether the server's name changes too. */
  const rename = async (nb: Notebook, value: string) => {
    const p = renameNotebook(nb.id, value);
    if (p) return p;
    const renamed = notebookName(nb.id);
    if (isNotebookSynced(nb.id) && renamed !== nb.name) {
      setConfirm({
        title: 'Rename it on the server too?',
        message: `“${renamed}” is synced. Your other devices see the new name too if it is renamed everywhere.`,
        confirmLabel: 'Only on this device',
        kind: 'plain',
        onConfirm: () => {},
        also: {
          label: 'Everywhere',
          kind: 'primary',
          onConfirm: () => void renameOnServer(nb.id).then((e) => e && setMessage({ text: e, error: true })),
        },
      });
    }
    return null;
  };

  const setSync = (nb: Notebook, on: boolean) => {
    if (switching) return;
    setMessage(null);
    setSwitching(nb.id);
    void setNotebookSync(nb.id, on).then((p) => {
      setSwitching('');
      if (p) setMessage({ text: p, error: true });
      askAgain();
    });
  };
  const toggleSync = (nb: Notebook, on: boolean) => {
    if (on) return setSync(nb, true);
    setConfirm({
      title: `Stop syncing “${nb.name}”?`,
      message: 'It is removed from the sync server. This device and your other devices keep their copy, but those copies stop syncing.',
      confirmLabel: 'Stop syncing',
      onConfirm: () => setSync(nb, false),
    });
  };

  const download = async (nb: Remote) => {
    if (downloading) return;
    setMessage(null);
    setDownloading({ id: nb.id, progress: 0 });
    const res = await downloadNotebook(nb, (progress) => setDownloading({ id: nb.id, progress }));
    setDownloading(null);
    if ('error' in res) setMessage({ text: res.error, error: true });
    else setMessage({ text: `“${notebookName(res.id)}” is on this device now.` });
    askAgain();
  };

  const askDeleteRemote = (nb: Remote) => {
    setMessage(null);
    setConfirm({
      title: `Delete “${nb.name}” from the server?`,
      message: `“${nb.name}” is deleted from the sync server for good. Your other devices keep their copy, but it stops syncing.`,
      confirmLabel: 'Delete from server',
      onConfirm: () =>
        void deleteOnServer(nb.id).then((p) => {
          setMessage(p ? { text: p, error: true } : { text: `“${nb.name}” was deleted from the server.` });
          askAgain();
        }),
    });
  };

  // ---- the rows ----

  const rowStyle = {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    minHeight: 44,
    paddingVertical: 4,
    paddingLeft: 12,
    paddingRight: 6,
  };
  const divider = (i: number) => (i > 0 ? { borderTopWidth: 1, borderTopColor: t.border } : null);

  const localRow = (nb: Notebook, i: number) => {
    const open = nb.id === current;
    const state = stateOf(nb.id);
    const synced = isNotebookSynced(nb.id);
    const failed = open && (state === 'full' || state === 'error' || state === 'offline') && !!detail;
    return (
      <View key={nb.id} style={divider(i)}>
        <View role="group" aria-label={open ? `${nb.name}, open` : nb.name} style={rowStyle}>
          <NotebookIcon size={iconSize} color={t.muted} />
          {/* The name, then its state – beside it when there is room, under it when narrow. */}
          <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 2, paddingVertical: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: t.text, fontSize: 15, flexShrink: 1 }}>
                {nb.name}
              </Text>
              {open && <CheckIcon size={Math.round(14 * k)} color={t.muted} />}
            </View>
            {syncOn && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <SyncStateIcon state={state} size={14} />
                <Text style={{ color: t.muted, fontSize: 13 }}>{switching === nb.id ? 'Working…' : SYNC_STATE_LABEL[state]}</Text>
              </View>
            )}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {canOpenWindows && !open && (
              <IconButton
                icon={<WindowIcon size={iconSize} color={t.muted} />}
                target={target}
                width={buttonWidth}
                title={`Open “${nb.name}” in a new window`}
                onPress={() =>
                  void openNotebookWindow(nb.id, nb.name).catch(() =>
                    setMessage({ text: `“${nb.name}” couldn’t be opened in a new window.`, error: true }),
                  )
                }
              />
            )}
            <IconButton
              icon={<RenameIcon size={iconSize} color={t.muted} />}
              target={target}
              width={buttonWidth}
              title={`Rename notebook “${nb.name}”`}
              onPress={() => setAsking({ kind: 'rename', notebook: nb })}
            />
            {notebooks.length > 1 && (
              <IconButton
                icon={<TrashIcon size={iconSize} color={t.muted} />}
                target={target}
                width={buttonWidth}
                title={`Delete notebook “${nb.name}”`}
                onPress={() => void askDelete(nb)}
              />
            )}
          </View>
          {syncOn && (
            <View style={{ paddingLeft: 6, paddingRight: 4 }}>
              <Toggle
                value={synced}
                accessibilityLabel={`Sync “${nb.name}”`}
                hitSlop={isWide ? 6 : 13}
                onValueChange={(on) => toggleSync(nb, on)}
              />
            </View>
          )}
        </View>
        {failed && (
          <Text role="alert" style={{ color: state === 'offline' ? t.muted : t.danger, fontSize: 13, paddingLeft: 12 + iconSize + 10, paddingRight: 12, paddingBottom: 8 }}>
            {detail}
          </Text>
        )}
      </View>
    );
  };

  const remoteRow = (nb: Remote, i: number) => {
    const here = downloading?.id === nb.id;
    return (
      <View key={`remote-${nb.id}`} role="group" aria-label={`${nb.name}, not on this device`} style={[rowStyle, divider(i)]}>
        <NotebookIcon size={iconSize} color={t.faint} />
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 10, rowGap: 2, paddingVertical: 4 }}>
          <Text numberOfLines={1} style={{ color: t.muted, fontSize: 15, flexShrink: 1 }}>
            {nb.name}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} aria-live={here ? 'polite' : undefined}>
            {here ? <ActivityIndicator size="small" color={t.muted} /> : <CloudDownloadIcon size={14} color={t.faint} />}
            <Text style={{ color: t.muted, fontSize: 13 }}>
              {here ? `Downloading… ${Math.round(downloading.progress * 100)} %` : 'Not on this device'}
            </Text>
          </View>
        </View>
        {!here && (
          <>
            <Button label="Download" a11yLabel={`Download “${nb.name}”`} onPress={() => void download(nb)} />
            <IconButton
              icon={<TrashIcon size={iconSize} color={t.muted} />}
              target={target}
              width={buttonWidth}
              title={`Delete “${nb.name}” from the server`}
              onPress={() => askDeleteRemote(nb)}
            />
          </>
        )}
      </View>
    );
  };

  const remoteList = syncOn && remote && 'list' in remote ? remote.list : [];
  return (
    <View nativeID={LIST_ID} style={{ marginTop: 20 }}>
      <Text
        ref={headingRef}
        role="heading"
        aria-level={3}
        {...({ tabIndex: -1 } as object) /* focusable from code (Manage notebooks…), not by Tab */}
        style={[{ color: t.text, fontSize: 16, fontWeight: '600' }, Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null]}
      >
        Notebooks
      </Text>
      <Text style={{ color: t.muted, fontSize: 13, marginTop: 2, lineHeight: 19 }}>
        {syncOn
          ? 'A notebook syncs on all your devices, or stays on each device by itself.'
          : 'Each notebook is a separate set of spaces on this device.'}
      </Text>
      <View role="list" aria-label="Notebooks" style={{ borderWidth: 1, borderColor: t.border, borderRadius: 10, marginTop: 10 }}>
        {notebooks.map((nb, i) => localRow(nb, i))}
        {remoteList.map((nb, i) => remoteRow(nb, notebooks.length + i))}
      </View>
      {syncOn && !remote && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <ActivityIndicator size="small" color={t.muted} />
          <Text style={{ color: t.muted, fontSize: 13 }}>Looking for notebooks on the server…</Text>
        </View>
      )}
      {syncOn && remote && 'error' in remote && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <Text style={{ color: t.muted, fontSize: 13, flexShrink: 1 }}>The notebooks on the server can’t be listed: {remote.error}</Text>
          <Button label="Try again" onPress={askAgain} />
        </View>
      )}
      {!!message && (
        <Text
          accessibilityLiveRegion="polite"
          aria-live="polite"
          style={{ color: message.error ? t.danger : t.muted, fontSize: 13, marginTop: 8 }}
        >
          {message.text}
        </Text>
      )}
      <View style={{ flexDirection: 'row', marginTop: 10 }}>
        <Button label="New notebook…" onPress={() => setAsking({ kind: 'new' })} />
      </View>

      <NewNotebookDialog visible={asking?.kind === 'new'} onClose={() => setAsking(null)} />
      <PromptDialog
        visible={asking?.kind === 'rename'}
        title="Rename notebook"
        label="Name"
        initial={asking?.kind === 'rename' ? asking.notebook.name : ''}
        confirmLabel="Rename"
        onSubmit={async (value) => (asking?.kind === 'rename' ? rename(asking.notebook, value) : null)}
        onClose={() => setAsking(null)}
      />
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} fallbackFocus={() => headingRef.current} />
    </View>
  );
}
