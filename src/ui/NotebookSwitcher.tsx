/**
 * The notebook switcher at the top of the sidebar, above the spaces: the open notebook's name and – when it syncs –
 * its sync state; pressing it opens a dropdown that hangs from it and floats over the sidebar (the spaces below don't
 * move). The dropdown lists this device's notebooks (the open one ticked) – each with Rename and Delete, on desktop
 * "Open in new window", and while sync is on "Sync this notebook" (its icon shows the state) – and "New notebook…".
 * Picking another notebook loads the app again in it (src/data/notebookActions.ts). Renaming or deleting a synced
 * notebook asks whether that goes for the server too.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { useTable, useValue } from 'tinybase/ui-react';
import { DEVICE, STATUS } from '@/data/local';
import { deleteNotebook, deleteQuestion, notebookPageCount, switchNotebook } from '@/data/notebookActions';
import { currentNotebookId, currentNotebookName, listNotebooks, notebookName, NOTEBOOKS, renameNotebook, type Notebook } from '@/data/notebooks';
import { deleteOnServer, renameOnServer, setNotebookSync } from '@/data/sync';
import { deviceSync, isNotebookSynced, notebookState, notebookSyncId, SYNC_STATE_LABEL } from '@/data/syncSettings';
import { canOpenWindows, openNotebookWindow } from '@/lib/notebookWindows';
import { ConfirmDialog, type Confirm } from './ConfirmDialog';
import { CheckIcon, ChevronIcon, LeadSlot, NotebookIcon, PlusIcon, RenameIcon, TrashIcon, useIconScale, WindowIcon } from './icons';
import { NewNotebookDialog } from './NewNotebookDialog';
import { focusLater, IconButton, Row, rowButtonWidth } from './primitives';
import { PromptDialog } from './PromptDialog';
import { SyncStateIcon } from './SyncStatus';
import { useShell } from './shell';
import { useTheme } from './theme';

type Asking = { kind: 'new' } | { kind: 'rename'; notebook: Notebook } | null;

export function NotebookSwitcher() {
  const t = useTheme();
  const k = useIconScale();
  const { isWide } = useShell();
  useTable(NOTEBOOKS, DEVICE); // re-render when the list changes (also from another window)
  useValue('syncKey', DEVICE);
  const status = String(useValue('status', STATUS) ?? 'off');
  const kind = String(useValue('kind', STATUS) ?? '');
  const detail = String(useValue('detail', STATUS) ?? '');
  const notebooks = listNotebooks();
  const current = currentNotebookId();
  const name = currentNotebookName();
  const syncOn = !!deviceSync();
  const stateOf = (id: string) => notebookState(id, current, status, kind);
  const openState = stateOf(current);
  const showState = openState !== 'off' && openState !== 'local';
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<Asking>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const buttonRef = useRef<any>(null);
  const boxRef = useRef<any>(null);
  const target = isWide ? 32 : 44; // touch needs a full 44pt target
  const buttonWidth = rowButtonWidth(isWide);
  const iconSize = Math.round(16 * Math.min(k, 1.5));

  // Web: a press outside the switcher closes the dropdown.
  useEffect(() => {
    if (!open || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const box = boxRef.current as HTMLElement | null;
      if (box && !box.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('touchstart', onDown, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('touchstart', onDown, true);
    };
  }, [open]);

  const closeMenu = (focusButton = true) => {
    setOpen(false);
    if (focusButton) focusLater(() => buttonRef.current);
  };
  // Esc closes the dropdown and puts focus back on the switcher.
  const onMenuKey = (e: any) => {
    if (e.nativeEvent?.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    closeMenu();
  };

  const askDelete = async (nb: Notebook) => {
    setOpen(false);
    const pages = await notebookPageCount(nb.id);
    const syncId = notebookSyncId(nb.id);
    const remove = (everywhere: boolean) => {
      setMessage({ text: `Saving a backup of “${nb.name}”…` });
      void deleteNotebook(nb.id).then(
        async (res) => {
          if (!res.ok) return setMessage({ text: res.error, error: true });
          const p = everywhere ? await deleteOnServer(syncId) : null;
          setMessage(
            p
              ? { text: `“${nb.name}” was deleted from this device, but not from the server: ${p}`, error: true }
              : { text: `“${nb.name}” was deleted${everywhere ? ' everywhere' : ''}. Its backup: ${res.backup}` },
          );
        },
        () => setMessage({ text: `“${nb.name}” couldn’t be deleted.`, error: true }),
      );
    };
    setConfirm(
      syncId
        ? {
            title: `Delete notebook “${nb.name}”?`,
            message: `${deleteQuestion(nb.name, pages)} “Everywhere” also deletes it from the sync server; your other devices keep their copy, but it stops syncing.`,
            confirmLabel: 'Only on this device',
            onConfirm: () => remove(false),
            also: { label: 'Everywhere', onConfirm: () => remove(true) },
          }
        : {
            title: `Delete notebook “${nb.name}”?`,
            message: deleteQuestion(nb.name, pages),
            confirmLabel: 'Delete notebook',
            onConfirm: () => remove(false),
          },
    );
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

  const toggleSync = (nb: Notebook) => {
    const on = !isNotebookSynced(nb.id);
    setMessage(null);
    void setNotebookSync(nb.id, on).then((p) => p && setMessage({ text: p, error: true }));
  };

  const buttons = (nb: Notebook) =>
    (canOpenWindows && nb.id !== current ? 1 : 0) + (syncOn ? 1 : 0) + 1 + (notebooks.length > 1 ? 1 : 0);

  return (
    <View ref={boxRef} style={{ zIndex: 10, paddingHorizontal: 8, paddingTop: 8 }} onKeyDown={open ? onMenuKey : undefined}>
      <Row
        ref={buttonRef}
        label={`Notebook: ${name}. ${showState ? `${SYNC_STATE_LABEL[openState]}. ` : ''}Switch notebook`}
        aria-expanded={open}
        aria-haspopup="menu"
        onPress={() => setOpen(!open)}
        style={{ paddingVertical: 7 }}
      >
        <LeadSlot>
          <NotebookIcon size={Math.round(16 * k)} color={t.muted} />
        </LeadSlot>
        <Text numberOfLines={1} style={{ color: t.text, fontSize: 14, fontWeight: '600', flex: 1 }}>
          {name}
        </Text>
        {showState && <SyncStateIcon state={openState} size={Math.round(14 * k)} />}
        <ChevronIcon size={Math.round(14 * k)} color={t.muted} dir={open ? 'up' : 'down'} />
      </Row>
      {open && (
        <View
          role="group"
          aria-label="Notebooks"
          style={{
            position: 'absolute',
            top: '100%',
            left: 8,
            right: 8,
            marginTop: 2,
            padding: 4,
            backgroundColor: t.popover,
            borderWidth: 1,
            borderColor: t.popoverBorder,
            borderRadius: 8,
            shadowColor: '#000',
            shadowOpacity: 0.12,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
            elevation: 6,
          }}
        >
          {notebooks.map((nb) => (
            <View key={nb.id}>
              <Row
                active={nb.id === current}
                aria-current={nb.id === current ? true : undefined}
                accessibilityLabel={nb.id === current ? `${nb.name}, open` : `Open notebook ${nb.name}`}
                style={{ paddingVertical: 0, minHeight: target, paddingRight: buttonWidth * buttons(nb) + 4 }}
                onPress={() => {
                  if (nb.id === current) return closeMenu();
                  setOpen(false);
                  void switchNotebook(nb.id);
                }}
              >
                <NotebookIcon size={iconSize} color={t.muted} />
                <Text numberOfLines={1} style={{ color: t.text, fontSize: 14, flexShrink: 1 }}>
                  {nb.name}
                </Text>
                {nb.id === current && <CheckIcon size={Math.round(14 * k)} color={t.muted} />}
              </Row>
              <View style={{ position: 'absolute', right: 0, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center' }}>
                {canOpenWindows && nb.id !== current && (
                  <IconButton
                    icon={<WindowIcon size={iconSize} color={t.muted} />}
                    target={target}
                    width={buttonWidth}
                    title={`Open “${nb.name}” in a new window`}
                    onPress={() => {
                      setOpen(false);
                      openNotebookWindow(nb.id, nb.name).catch(() => setMessage({ text: `“${nb.name}” couldn’t be opened in a new window.`, error: true }));
                    }}
                  />
                )}
                {syncOn && (
                  <IconButton
                    icon={<SyncStateIcon state={stateOf(nb.id)} size={iconSize} />}
                    target={target}
                    width={buttonWidth}
                    pressed={isNotebookSynced(nb.id)}
                    title={`Sync this notebook “${nb.name}” (${SYNC_STATE_LABEL[stateOf(nb.id)]})`}
                    onPress={() => toggleSync(nb)}
                  />
                )}
                <IconButton
                  icon={<RenameIcon size={iconSize} color={t.muted} />}
                  target={target}
                  width={buttonWidth}
                  title={`Rename notebook “${nb.name}”`}
                  onPress={() => {
                    setOpen(false);
                    setAsking({ kind: 'rename', notebook: nb });
                  }}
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
            </View>
          ))}
          <Row
            style={{ minHeight: target, paddingVertical: 0 }}
            onPress={() => {
              setOpen(false);
              setAsking({ kind: 'new' });
            }}
          >
            <PlusIcon size={Math.round(14 * k)} color={t.muted} />
            <Text style={{ color: t.muted, fontSize: 14 }}>New notebook…</Text>
          </Row>
        </View>
      )}
      {showState && (openState === 'full' || openState === 'error') && !!detail && !message && (
        <Text accessibilityLiveRegion="polite" style={{ color: t.muted, fontSize: 12, paddingHorizontal: 10, paddingTop: 4 }}>
          {detail}
        </Text>
      )}
      {!!message && (
        <Text
          accessibilityLiveRegion="polite"
          aria-live="polite"
          style={{ color: message.error ? t.danger : t.muted, fontSize: 12, paddingHorizontal: 10, paddingTop: 4 }}
        >
          {message.text}
        </Text>
      )}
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
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} fallbackFocus={() => buttonRef.current} />
    </View>
  );
}
