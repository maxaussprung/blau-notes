import { router, usePathname } from 'expo-router';
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, Text, useColorScheme, View } from 'react-native';
import { useCell, useRowIds, useSliceRowIds, useTable, useValue } from 'tinybase/ui-react';
import { DEVICE } from '@/data/local';
import { autoBackupOn } from '@/data/backup';
import { childPages, createSpace, isPageAlive, liveSpaceIds, movePage, pagePath, primarySpaceId, setPrimarySpace, setSpaceColor, trashSpace } from '@/data/model';
import { PAGE_LINKS, indexes, store } from '@/data/store';
import { chrome, dragRegion, isMacDesktopApp, TITLE_BAR_HEIGHT, webData } from '@/lib/desktop';
import { comboText } from '@/lib/shortcuts';
import { focusLater, IconButton, radioKeys, Row, rowButtonWidth, SectionLabel, spaceKey } from './primitives';
import { useOffersKeyboardShortcuts, useShell } from './shell';
import { SPACE_COLOR_IDS, SPACE_COLORS, SpaceColor, useSpaceColor } from './spaceColors';
import { ChevronIcon, FeedbackIcon, HomeIcon, KeyboardIcon, LEAD_WIDTH, LeadSlot, PageIcon, PlusIcon, SettingsIcon, StarIcon, TaskIcon, TrashIcon, useIconScale } from './icons';
import { SyncStateIcon, useSyncState } from './SyncStatus';
import { WebStorageHint } from './WebStorageNotice';
import { useTheme } from './theme';
import { movedMessage, parentOf, TreeDragOverlay, usePageTreeDrag, useTreeDrag } from './pageTreeDrag';

function go(path: string, close: () => void) {
  router.push(path as any);
  close();
}

function PageTitle({ pageId, style }: { pageId: string; style?: any }) {
  const title = useCell('pages', pageId, 'title') as string | undefined;
  const t = useTheme();
  return (
    <Text numberOfLines={1} style={[{ color: t.text, fontSize: 14, flex: 1 }, style]}>
      {title || 'Untitled'}
    </Text>
  );
}

/** The tree's single tab stop (roving focus): the row focused last, else the space's root page. */
const TreeFocus = createContext<{ stop: string; setStop: (pageId: string) => void }>({ stop: '', setStop: () => {} });

/** Keyboard focus to another visible row of the tree containing `row` (web: refs are DOM nodes). */
function treeRows(row: any): any[] {
  const tree = row?.closest?.('[role="tree"]');
  return tree ? [...tree.querySelectorAll('[role="treeitem"]')] : [];
}

function TreeNode({ pageId, depth, close }: { pageId: string; depth: number; close: () => void }) {
  const t = useTheme();
  const k = useIconScale(); // icons follow the system text size like the titles
  const path = usePathname();
  const childBlocks = useSliceRowIds(PAGE_LINKS, pageId, indexes);
  const [open, setOpenState] = useState(depth === 0);
  const { stop, setStop } = useContext(TreeFocus);
  const active = path === `/page/${pageId}`;
  // Navigating to a page (link, search, breadcrumb, back) unfolds the tree down to it.
  const openPageId = path.startsWith('/page/') ? decodeURIComponent(path.slice('/page/'.length)) : '';
  const [revealed, setRevealed] = useState('');
  if (openPageId !== revealed) {
    setRevealed(openPageId);
    if (openPageId && openPageId !== pageId && !open && pagePath(openPageId).includes(pageId)) setOpenState(true);
  }
  const hasChildren = childBlocks.length > 0;
  const setOpen = (next: boolean) => {
    // Folding away the row that holds the tab stop hands it to this row.
    if (!next && stop !== pageId && pagePath(stop).includes(pageId)) setStop(pageId);
    setOpenState(next);
  };
  // Drag and drop (src/ui/pageTreeDrag.tsx): the row tells the drag where it is and how to unfold it.
  const { api: drag, draggingId } = useTreeDrag();
  const rowView = useRef<any>(null);
  useEffect(() => {
    if (!drag) return;
    return drag.register(pageId, { view: rowView.current, depth, open, hasChildren, setOpen: setOpenState });
  }, [drag, pageId, depth, open, hasChildren]);
  const onKeyDown = (e: any) => {
    const key = e.nativeEvent?.key;
    const ne = e.nativeEvent ?? {};
    // ⌘/Ctrl+Shift or Alt+Shift + arrows: move the page (like moving a block in the editor).
    if (ne.shiftKey && (ne.metaKey || ne.ctrlKey || ne.altKey) && key?.startsWith('Arrow')) {
      e.preventDefault();
      const moved = keyboardMovePage(pageId, key);
      if (!moved) return;
      if (moved.into) drag?.unfold(moved.into);
      drag?.announce(moved.message);
      setStop(pageId);
      // The row moves in the DOM (another parent): keep keyboard focus on it.
      // (Rendered a frame or two later: try for a short while.)
      let tries = 20;
      const refocus = () => {
        const el = document.getElementById(treeRowId(pageId));
        if (el?.isConnected && document.activeElement !== el) el.focus();
        if (document.activeElement !== el && --tries > 0) requestAnimationFrame(refocus);
      };
      requestAnimationFrame(refocus);
      return;
    }
    if (ne.metaKey || ne.ctrlKey || ne.altKey) return;
    const rows = treeRows(e.currentTarget);
    const i = rows.indexOf(e.currentTarget);
    const focus = (row: any) => row?.focus();
    if (key === 'ArrowDown') focus(rows[i + 1]);
    else if (key === 'ArrowUp') focus(rows[i - 1]);
    else if (key === 'Home') focus(rows[0]);
    else if (key === 'End') focus(rows[rows.length - 1]);
    else if (key === 'ArrowRight') {
      if (hasChildren && !open) setOpen(true);
      else if (hasChildren) focus(rows[i + 1]);
    } else if (key === 'ArrowLeft') {
      if (hasChildren && open) setOpen(false);
      else {
        // To the parent: the closest row above with a lower level.
        for (let j = i - 1; j >= 0; j--) {
          if (Number(rows[j].getAttribute('aria-level')) < depth + 1) {
            focus(rows[j]);
            break;
          }
        }
      }
    } else return;
    e.preventDefault();
  };
  return (
    <View role="none" style={draggingId === pageId ? { opacity: 0.4 } : undefined}>
      <View ref={rowView} {...(depth > 0 && drag ? drag.rowProps(pageId) : {})}>
      <Row
        nativeID={treeRowId(pageId)}
        role="treeitem"
        aria-level={depth + 1}
        aria-expanded={hasChildren ? open : undefined}
        aria-selected={active}
        aria-current={active ? 'page' : undefined}
        tabIndex={stop === pageId ? 0 : -1}
        onFocus={() => setStop(pageId)}
        onKeyDown={onKeyDown}
        active={active}
        onPress={() => !drag?.swallowPress() && go(`/page/${pageId}`, close)}
        onPressOut={drag?.pressOut}
        style={{ paddingLeft: 6 + depth * 14, paddingVertical: 4 }}
      >
        <Pressable
          aria-hidden
          tabIndex={-1}
          onPress={() => !drag?.swallowPress() && setOpen(!open)}
          onPressOut={drag?.pressOut}
          style={{ width: Math.round(16 * k), height: Math.round(16 * k), alignItems: 'center', justifyContent: 'center' }}
        >
          {hasChildren && <ChevronIcon size={Math.round(12 * k)} color={t.muted} dir={open ? 'down' : 'right'} />}
        </Pressable>
        {/* 22 high like the title's line, so rows keep their height. */}
        <View style={{ height: Math.round(22 * k), justifyContent: 'center' }}>
          {depth === 0 ? <HomeIcon size={Math.round(16 * k)} color={t.muted} /> : <PageIcon size={Math.round(16 * k)} color={t.muted} />}
        </View>
        <PageTitle pageId={pageId} />
      </Row>
      </View>
      {open && hasChildren && (
        <View role="group">
          {childBlocks.map((b) => <TreeChild key={b} blockId={b} depth={depth + 1} close={close} />)}
        </View>
      )}
    </View>
  );
}

/**
 * The current space's page tree: ↑↓ move, → unfolds / goes to the first child, ← folds / goes to the parent;
 * with ⌘/Ctrl+Shift or Alt+Shift the arrows move the page. Drag a page to move it (src/ui/pageTreeDrag.tsx).
 */
function PageTree({ rootPageId, close, panHandlers }: { rootPageId: string; close: () => void; panHandlers: object }) {
  const { api: drag } = useTreeDrag();
  const [focused, setFocused] = useState('');
  // The remembered row may be gone (trashed, other space): fall back to the root.
  const stop = focused && isPageAlive(focused) && pagePath(focused)[0] === rootPageId ? focused : rootPageId;
  const value = { stop, setStop: setFocused };
  return (
    <TreeFocus.Provider value={value}>
      <View
        ref={(v) => drag?.setTree(v)}
        role="tree"
        aria-label="Pages"
        {...panHandlers}
        // Rows are buttons: dragging over them never selects their text (web).
        style={Platform.OS === 'web' ? ({ userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as any) : undefined}
      >
        <TreeNode key={rootPageId} pageId={rootPageId} depth={0} close={close} />
        <TreeDragOverlay />
      </View>
    </TreeFocus.Provider>
  );
}

/** DOM id of a page's row (web), to keep focus on it after a keyboard move. */
const treeRowId = (pageId: string) => `tree-page-${pageId}`;

/**
 * ⌘/Ctrl+Shift+↑/↓ (Alt+Shift+↑/↓): before the previous / after the next sibling; +→: last sub-page of the
 * previous sibling; +←: out one level, right after its parent. Returns what happened, or null (nothing moved).
 */
function keyboardMovePage(pageId: string, key: string): { into?: string; message: string } | null {
  const parent = parentOf(pageId);
  if (!parent) return null;
  const siblings = childPages(parent);
  const i = siblings.indexOf(pageId);
  if (i < 0) return null;
  let to = parent;
  let ok = false;
  if (key === 'ArrowUp' && i > 0) ok = movePage(pageId, parent, { before: siblings[i - 1] });
  else if (key === 'ArrowDown' && i < siblings.length - 1) ok = movePage(pageId, parent, { after: siblings[i + 1] });
  else if (key === 'ArrowRight' && i > 0) ok = movePage(pageId, (to = siblings[i - 1]), 'end');
  else if (key === 'ArrowLeft' && parentOf(parent)) ok = movePage(pageId, (to = parentOf(parent)), { after: parent });
  if (!ok) return null;
  return { into: key === 'ArrowRight' ? to : undefined, message: movedMessage(pageId, to, parent) };
}

function TreeChild({ blockId, depth, close }: { blockId: string; depth: number; close: () => void }) {
  const child = useCell('blocks', blockId, 'childPageId') as string | undefined;
  if (!child) return null;
  return <TreeNode pageId={child} depth={depth} close={close} />;
}

function SpaceSwitcher({ close }: { close: () => void }) {
  const t = useTheme();
  const k = useIconScale();
  const { currentSpaceId, setCurrentSpaceId, isWide } = useShell();
  useTable('spaces'); // re-render on space changes
  const primary = primarySpaceId();
  const [open, setOpen] = useState(false);
  const path = usePathname();
  // Going somewhere else closes the menu.
  const [menuPath, setMenuPath] = useState(path);
  if (path !== menuPath) {
    setMenuPath(path);
    setOpen(false);
  }
  const spaces = liveSpaceIds();
  const switcherRef = useRef<any>(null);
  const currentTitle = (useCell('pages', rootPageOf(currentSpaceId), 'title') as string | undefined) || 'Untitled';
  // Esc closes the menu and puts focus back on the switcher.
  const onMenuKey = (e: any) => {
    if (e.nativeEvent?.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    setOpen(false);
    focusLater(() => switcherRef.current);
  };
  return (
    <View>
      <Row
        ref={switcherRef}
        label={`Space: ${currentTitle}. Switch space`}
        aria-expanded={open}
        onKeyDown={open ? onMenuKey : undefined}
        onPress={() => setOpen(!open)}
        style={{ paddingVertical: 8 }}
      >
        <SpaceBadge spaceId={currentSpaceId} />
        <PageTitle pageId={rootPageOf(currentSpaceId)} style={{ fontWeight: '600' }} />
        <ChevronIcon size={Math.round(14 * k)} color={t.muted} dir={open ? 'up' : 'down'} />
      </Row>
      {open && (
        <View
          onKeyDown={onMenuKey}
          role="group"
          aria-label="Spaces"
          style={{ marginLeft: 8, marginBottom: 6, borderLeftWidth: 1, borderLeftColor: t.border, paddingLeft: 4 }}
        >
          {spaces.map((sid) => (
            // The active space's highlight wraps its row and the colour swatches under it as one group.
            <View key={sid} style={sid === currentSpaceId ? { backgroundColor: t.active, borderRadius: 6 } : undefined}>
              <View>
                <Row
                  active={sid === currentSpaceId}
                  aria-current={sid === currentSpaceId ? true : undefined}
                  // The star and delete buttons set the height; keep the row no taller than them (they sit on top,
                  // not inside: a button can't contain another button).
                  style={{ paddingVertical: 0, paddingRight: rowButtonWidth(isWide) * (spaces.length > 1 ? 2 : 1) + 4, minHeight: isWide ? 32 : 44 }}
                  onPress={() => {
                    setCurrentSpaceId(sid);
                    setOpen(false);
                    go(`/page/${rootPageOf(sid)}`, close);
                  }}
                >
                  <SpaceBadge spaceId={sid} size={16} />
                  <PageTitle pageId={rootPageOf(sid)} />
                </Row>
                <View style={{ position: 'absolute', right: 0, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center' }}>
                  {/* ★ marks the primary space (opens at start); another's star moves it there – always exactly one. */}
                  <IconButton
                    icon={
                      <StarIcon
                        size={Math.round(16 * Math.min(k, 1.5))}
                        color={sid === primary ? t.starStroke : t.muted}
                        fill={sid === primary ? t.star : undefined}
                      />
                    }
                    target={isWide ? 32 : 44}
                    width={rowButtonWidth(isWide)}
                    pressed={sid === primary}
                    disabled={sid === primary}
                    title={
                      sid === primary
                        ? 'Primary space, opens on startup'
                        : `Make ${String(store.getCell('pages', rootPageOf(sid), 'title') || 'Untitled')} the primary space`
                    }
                    onPress={() => setPrimarySpace(sid)}
                  />
                  {spaces.length > 1 && (
                    <IconButton
                      icon={<TrashIcon size={Math.round(16 * Math.min(k, 1.5))} color={t.muted} />}
                      // Touch needs a full 44pt height; with a mouse 32px is plenty and keeps the row compact.
                      target={isWide ? 32 : 44}
                      width={rowButtonWidth(isWide)}
                      title={`Move space “${String(store.getCell('pages', rootPageOf(sid), 'title') || 'Untitled')}” to trash`}
                      onPress={() => {
                        trashSpace(sid);
                        if (sid === currentSpaceId) {
                          const next = primarySpaceId() ?? '';
                          setCurrentSpaceId(next);
                          go(`/page/${rootPageOf(next)}`, close);
                        }
                        focusLater(() => switcherRef.current);
                      }}
                    />
                  )}
                </View>
              </View>
              {/* The colour belongs to the active space, so its swatches sit right under it. */}
              {sid === currentSpaceId && <SpaceColorPicker spaceId={sid} />}
            </View>
          ))}
          <Row
            onPress={() => {
              const { spaceId, rootPageId } = createSpace('');
              setCurrentSpaceId(spaceId);
              setOpen(false);
              go(`/page/${rootPageId}?focusTitle=1`, close);
            }}
          >
            <PlusIcon size={Math.round(14 * k)} color={t.muted} />
            <Text style={{ color: t.muted, fontSize: 14 }}>New space</Text>
          </Row>
        </View>
      )}
    </View>
  );
}

function rootPageOf(spaceId: string): string {
  return String(store.getCell('spaces', spaceId, 'rootPageId') ?? '');
}

/** Rounded square in the space's color with the space's initial. */
function SpaceBadge({ spaceId, size: base = LEAD_WIDTH }: { spaceId: string; size?: number }) {
  const t = useTheme();
  const size = Math.round(base * useIconScale()); // its letter and the title beside it follow the text size
  const color = useSpaceColor(spaceId);
  const title = (useCell('pages', rootPageOf(spaceId), 'title') as string | undefined) || '?';
  return (
    <View style={{ width: size, height: size, borderRadius: size / 4.5, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text allowFontScaling={false} style={{ color: t.onSpace, fontSize: size * 0.55, fontWeight: '700' }}>{[...title.trim()][0]?.toUpperCase() ?? '?'}</Text>
    </View>
  );
}

/** Swatches to change the current space's color. */
function SpaceColorPicker({ spaceId }: { spaceId: string }) {
  const t = useTheme();
  const current = (useCell('spaces', spaceId, 'color') as SpaceColor | undefined) ?? 'blue';
  const dark = useColorScheme() === 'dark';
  const select = (i: number) => setSpaceColor(spaceId, SPACE_COLOR_IDS[i]);
  return (
    <View
      role="radiogroup"
      aria-label="Space color"
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 10, paddingTop: 4, paddingBottom: 8 }}
    >
      {SPACE_COLOR_IDS.map((c, i) => (
        <Pressable
          key={c}
          role="radio"
          aria-checked={c === current}
          accessibilityLabel={SPACE_COLORS[c].label}
          // One tab stop for the group (the chosen colour); arrows move between colours.
          tabIndex={c === current ? 0 : -1}
          {...spaceKey(() => setSpaceColor(spaceId, c), radioKeys(i, SPACE_COLOR_IDS.length, select))}
          onPress={() => setSpaceColor(spaceId, c)}
          hitSlop={4}
          style={({ focused }: any) => ({
            width: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: dark ? SPACE_COLORS[c].dark : SPACE_COLORS[c].light,
            borderWidth: 2,
            borderColor: c === current || focused ? t.text : 'transparent',
          })}
        />
      ))}
    </View>
  );
}

function OpenTaskCount() {
  const t = useTheme();
  const blocks = useTable('blocks');
  useTable('pages');
  useTable('spaces');
  let n = 0;
  for (const [, b] of Object.entries(blocks)) {
    if (b.type === 'task' && !b.trashedAt && !b.checked && isPageAlive(String(b.pageId))) n++;
  }
  if (!n) return null;
  return <Text style={{ color: t.muted, fontSize: 12 }}>{n}</Text>;
}

export function Sidebar() {
  const t = useTheme();
  const k = useIconScale();
  const icon = Math.round(16 * k); // like the labels beside them
  const path = usePathname();
  const { currentSpaceId, setSidebarOpen, isWide, openFeedback, openShortcuts } = useShell();
  const offersShortcuts = useOffersKeyboardShortcuts();
  useRowIds('spaces');
  const rootPageId = String(rootPageOf(currentSpaceId));
  const close = () => !isWide && setSidebarOpen(false);
  const treeDrag = usePageTreeDrag();
  return (
    <View role="navigation" aria-label="Sidebar" style={{ flex: 1, backgroundColor: t.sidebar }} {...webData(chrome)}>
      {/* macOS desktop app: room for the traffic lights, and a handle to drag the window. */}
      {isMacDesktopApp && <View style={{ height: TITLE_BAR_HEIGHT }} {...webData(dragRegion)} />}
      <ScrollView {...treeDrag.scrollProps} contentContainerStyle={{ padding: 8, paddingBottom: 24 }}>
        <SpaceSwitcher close={close} />

        <View style={{ marginTop: 4 }}>
          <Row active={path === '/todos'} aria-current={path === '/todos' ? 'page' : undefined} onPress={() => go('/todos', close)}>
            <LeadSlot>
              <TaskIcon size={icon} color={t.muted} />
            </LeadSlot>
            <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>To-dos</Text>
            <OpenTaskCount />
          </Row>
        </View>

        <SectionLabel>Pages</SectionLabel>
        <treeDrag.Provider value={treeDrag.value}>
          {rootPageId ? <PageTree key={rootPageId} rootPageId={rootPageId} close={close} panHandlers={treeDrag.panHandlers} /> : null}
        </treeDrag.Provider>
        {/* Screen readers hear where a moved page went. */}
        <Text accessibilityLiveRegion="polite" aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', opacity: 0 }}>
          {treeDrag.announcement}
        </Text>
      </ScrollView>
      <WebStorageHint />
      <View style={{ borderTopWidth: 1, borderTopColor: t.border, padding: 8 }}>
        <Row active={path === '/trash'} aria-current={path === '/trash' ? 'page' : undefined} onPress={() => go('/trash', close)}>
          <TrashIcon size={icon} color={t.muted} />
          <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Trash</Text>
        </Row>
        {/* Feedback and Keyboard shortcuts: dialogs over the page, each with its key at the end of the row. */}
        <Row
          onPress={() => {
            close();
            openFeedback();
          }}
        >
          <FeedbackIcon size={icon} color={t.muted} />
          <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Feedback</Text>
          {isWide && Platform.OS === 'web' && <Text style={{ color: t.faint, fontSize: 12 }}>{comboText(['Mod', 'Shift', 'I'])}</Text>}
        </Row>
        {offersShortcuts && (
          <Row
            onPress={() => {
              close();
              openShortcuts();
            }}
          >
            <KeyboardIcon size={icon} color={t.muted} />
            <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Keyboard shortcuts</Text>
            {isWide && Platform.OS === 'web' && <Text style={{ color: t.faint, fontSize: 12 }}>{comboText(['Mod', '/'])}</Text>}
          </Row>
        )}
        <SettingsRow active={path === '/settings'} onPress={() => go('/settings', close)} />
      </View>
    </View>
  );
}

function BackupDueBadge() {
  const t = useTheme();
  // Only a warning for someone who switched daily backups on (and e.g. hasn't chosen the folder yet).
  const dueValue = useValue('backupDue', DEVICE);
  const autoValue = useValue('autoBackup', DEVICE);
  const due = !!dueValue && autoBackupOn(autoValue);
  return due ? <Text style={{ color: t.warning, fontSize: 12 }}>Backup due</Text> : null;
}

/** Settings, followed by the open profile's sync state (a small cloud) while it syncs. */
function SettingsRow({ active, onPress }: { active: boolean; onPress: () => void }) {
  const t = useTheme();
  const icon = Math.round(16 * useIconScale());
  const { state, label } = useSyncState();
  return (
    <Row active={active} aria-current={active ? 'page' : undefined} accessibilityLabel={state === 'off' ? 'Settings' : `Settings. ${label}`} onPress={onPress}>
      <SettingsIcon size={icon} color={t.muted} />
      <Text style={{ color: t.text, fontSize: 14 }}>Settings</Text>
      {state !== 'off' && <SyncStateIcon state={state} size={14} />}
      <View style={{ flex: 1 }} />
      <BackupDueBadge />
    </Row>
  );
}
