/**
 * The notebook switcher at the top of the sidebar, above the spaces: the open notebook's name; pressing it opens a
 * dropdown that hangs from it and floats over the sidebar (the spaces below don't move). The dropdown lists this
 * device's notebooks (the open one ticked) – each with Rename and Delete, and on desktop "Open in new window" – and
 * "New notebook…". Picking another notebook loads the app again in it (src/data/notebookActions.ts).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { useTable } from 'tinybase/ui-react';
import { DEVICE } from '@/data/local';
import { createNotebook, deleteNotebook, deleteQuestion, notebookPageCount, switchNotebook } from '@/data/notebookActions';
import { currentNotebookId, currentNotebookName, listNotebooks, NOTEBOOKS, renameNotebook, type Notebook } from '@/data/notebooks';
import { canOpenWindows, openNotebookWindow } from '@/lib/notebookWindows';
import { ConfirmDialog, type Confirm } from './ConfirmDialog';
import { CheckIcon, ChevronIcon, NotebookIcon, PlusIcon, RenameIcon, TrashIcon, useIconScale, WindowIcon } from './icons';
import { focusLater, IconButton, Row } from './primitives';
import { PromptDialog } from './PromptDialog';
import { useShell } from './shell';
import { useTheme } from './theme';

type Asking = { kind: 'new' } | { kind: 'rename'; notebook: Notebook } | null;

export function NotebookSwitcher() {
  const t = useTheme();
  const k = useIconScale();
  const { isWide } = useShell();
  useTable(NOTEBOOKS, DEVICE); // re-render when the list changes (also from another window)
  const notebooks = listNotebooks();
  const current = currentNotebookId();
  const name = currentNotebookName();
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<Asking>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const buttonRef = useRef<any>(null);
  const boxRef = useRef<any>(null);
  const target = isWide ? 32 : 44; // touch needs a full 44pt target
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
    setConfirm({
      title: `Delete notebook “${nb.name}”?`,
      message: deleteQuestion(nb.name, pages),
      confirmLabel: 'Delete notebook',
      onConfirm: () => {
        setMessage({ text: `Saving a backup of “${nb.name}”…` });
        void deleteNotebook(nb.id).then(
          (res) =>
            setMessage(
              res.ok ? { text: `“${nb.name}” was deleted. Its backup: ${res.backup}` } : { text: res.error, error: true },
            ),
          () => setMessage({ text: `“${nb.name}” couldn’t be deleted.`, error: true }),
        );
      },
    });
  };

  const buttons = (nb: Notebook) => (canOpenWindows && nb.id !== current ? 1 : 0) + 1 + (notebooks.length > 1 ? 1 : 0);

  return (
    <View ref={boxRef} style={{ zIndex: 10, paddingHorizontal: 8, paddingTop: 8 }} onKeyDown={open ? onMenuKey : undefined}>
      <Row
        ref={buttonRef}
        label={`Notebook: ${name}. Switch notebook`}
        aria-expanded={open}
        aria-haspopup="menu"
        onPress={() => setOpen(!open)}
        style={{ paddingVertical: 7 }}
      >
        <NotebookIcon size={Math.round(16 * k)} color={t.muted} />
        <Text numberOfLines={1} style={{ color: t.text, fontSize: 14, fontWeight: '600', flex: 1 }}>
          {name}
        </Text>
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
                style={{ paddingVertical: 0, minHeight: target, paddingRight: target * buttons(nb) }}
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
                    title={`Open “${nb.name}” in a new window`}
                    onPress={() => {
                      setOpen(false);
                      openNotebookWindow(nb.id, nb.name).catch(() => setMessage({ text: `“${nb.name}” couldn’t be opened in a new window.`, error: true }));
                    }}
                  />
                )}
                <IconButton
                  icon={<RenameIcon size={iconSize} color={t.muted} />}
                  target={target}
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
      {!!message && (
        <Text
          accessibilityLiveRegion="polite"
          aria-live="polite"
          style={{ color: message.error ? t.danger : t.muted, fontSize: 12, paddingHorizontal: 10, paddingTop: 4 }}
        >
          {message.text}
        </Text>
      )}
      <PromptDialog
        visible={asking?.kind === 'new'}
        title="New notebook"
        hint="A notebook is a separate set of spaces, kept on this device."
        label="Name"
        confirmLabel="Create"
        onSubmit={createNotebook}
        onClose={() => setAsking(null)}
      />
      <PromptDialog
        visible={asking?.kind === 'rename'}
        title="Rename notebook"
        label="Name"
        initial={asking?.kind === 'rename' ? asking.notebook.name : ''}
        confirmLabel="Rename"
        onSubmit={async (value) => (asking?.kind === 'rename' ? renameNotebook(asking.notebook.id, value) : null)}
        onClose={() => setAsking(null)}
      />
      <ConfirmDialog confirm={confirm} onClose={() => setConfirm(null)} fallbackFocus={() => buttonRef.current} />
    </View>
  );
}
