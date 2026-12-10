/**
 * The notebook switcher at the top of the sidebar, above the spaces: the open notebook's name and – when it syncs –
 * its sync state; pressing it opens a dropdown that hangs from it and floats over the sidebar (the spaces below don't
 * move). The dropdown only switches: this device's notebooks (the open one ticked, a small cloud for each that
 * syncs), "New notebook…" and "Manage notebooks…" – Settings, where each notebook's actions are (rename, delete,
 * open in a new window, sync; src/ui/NotebookList.tsx). Picking another notebook loads the app again in it
 * (src/data/notebookActions.ts).
 */
import { router } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { useTable, useValue } from 'tinybase/ui-react';
import { DEVICE, STATUS } from '@/data/local';
import { switchNotebook } from '@/data/notebookActions';
import { currentNotebookId, currentNotebookName, listNotebooks, NOTEBOOKS } from '@/data/notebooks';
import { notebookState, SYNC_STATE_LABEL } from '@/data/syncSettings';
import { CheckIcon, ChevronIcon, LeadSlot, NotebookIcon, PlusIcon, SettingsIcon, useIconScale } from './icons';
import { NewNotebookDialog } from './NewNotebookDialog';
import { showNotebookList } from './NotebookList';
import { focusLater, Row } from './primitives';
import { SyncStateIcon } from './SyncStatus';
import { useShell } from './shell';
import { useTheme } from './theme';

/** States worth a cloud in the switcher: the notebook syncs (not "off" or "only on this device"). */
const shows = (s: string) => s !== 'off' && s !== 'local';

export function NotebookSwitcher() {
  const t = useTheme();
  const k = useIconScale();
  const { isWide, setSidebarOpen } = useShell();
  useTable(NOTEBOOKS, DEVICE); // re-render when the list changes (also from another window)
  useValue('syncKey', DEVICE);
  const status = String(useValue('status', STATUS) ?? 'off');
  const kind = String(useValue('kind', STATUS) ?? '');
  const detail = String(useValue('detail', STATUS) ?? '');
  const notebooks = listNotebooks();
  const current = currentNotebookId();
  const name = currentNotebookName();
  const stateOf = (id: string) => notebookState(id, current, status, kind);
  const openState = stateOf(current);
  const showState = shows(openState);
  const [open, setOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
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
          {notebooks.map((nb) => {
            const state = stateOf(nb.id);
            return (
              <Row
                key={nb.id}
                active={nb.id === current}
                aria-current={nb.id === current ? true : undefined}
                accessibilityLabel={`${nb.id === current ? `${nb.name}, open` : `Open notebook ${nb.name}`}${shows(state) ? ` (${SYNC_STATE_LABEL[state]})` : ''}`}
                style={{ paddingVertical: 0, minHeight: target }}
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
                <View style={{ flex: 1 }} />
                {shows(state) && <SyncStateIcon state={state} size={Math.round(14 * k)} />}
              </Row>
            );
          })}
          <Row
            style={{ minHeight: target, paddingVertical: 0 }}
            onPress={() => {
              setOpen(false);
              setNewOpen(true);
            }}
          >
            <PlusIcon size={Math.round(14 * k)} color={t.muted} />
            <Text style={{ color: t.muted, fontSize: 14 }}>New notebook…</Text>
          </Row>
          <Row
            style={{ minHeight: target, paddingVertical: 0 }}
            onPress={() => {
              setOpen(false);
              if (!isWide) setSidebarOpen(false);
              router.push('/settings');
              showNotebookList();
            }}
          >
            <SettingsIcon size={Math.round(14 * k)} color={t.muted} />
            <Text style={{ color: t.muted, fontSize: 14 }}>Manage notebooks…</Text>
          </Row>
        </View>
      )}
      {showState && (openState === 'full' || openState === 'error') && !!detail && (
        <Text accessibilityLiveRegion="polite" style={{ color: t.muted, fontSize: 12, paddingHorizontal: 10, paddingTop: 4 }}>
          {detail}
        </Text>
      )}
      <NewNotebookDialog visible={newOpen} onClose={() => setNewOpen(false)} />
    </View>
  );
}
