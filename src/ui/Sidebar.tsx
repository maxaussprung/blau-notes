import { router, usePathname } from 'expo-router';
import React, { useState } from 'react';
import { Pressable, ScrollView, Text, useColorScheme, View } from 'react-native';
import { useCell, useRowIds, useSliceRowIds, useTable, useValue } from 'tinybase/ui-react';
import { STATUS } from '@/data/local';
import { SyncDot } from './SyncStatus';
import { createSpace, isPageAlive, liveSpaceIds, pagePath, setSpaceColor, trashSpace } from '@/data/model';
import { PAGE_LINKS, indexes, store } from '@/data/store';
import { chrome, dragRegion, isMacDesktopApp, TITLE_BAR_HEIGHT, webData } from '@/lib/desktop';
import { comboText } from '@/lib/shortcuts';
import { IconButton, Row, SectionLabel } from './primitives';
import { useShell } from './shell';
import { SPACE_COLOR_IDS, SPACE_COLORS, SpaceColor, useSpaceColor } from './spaceColors';
import { FeedbackIcon, SettingsIcon, TodoIcon, TrashIcon } from './icons';
import { useTheme } from './theme';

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

function TreeNode({ pageId, depth, close }: { pageId: string; depth: number; close: () => void }) {
  const t = useTheme();
  const path = usePathname();
  const childBlocks = useSliceRowIds(PAGE_LINKS, pageId, indexes);
  const [open, setOpen] = useState(depth === 0);
  const active = path === `/page/${pageId}`;
  // Navigating to a page (link, search, breadcrumb, back) unfolds the tree down to it.
  const openPageId = path.startsWith('/page/') ? decodeURIComponent(path.slice('/page/'.length)) : '';
  const [revealed, setRevealed] = useState('');
  if (openPageId !== revealed) {
    setRevealed(openPageId);
    if (openPageId && openPageId !== pageId && !open && pagePath(openPageId).includes(pageId)) setOpen(true);
  }
  return (
    <View>
      <Row active={active} onPress={() => go(`/page/${pageId}`, close)} style={{ paddingLeft: 6 + depth * 14, paddingVertical: 4 }}>
        <Text
          onPress={() => setOpen(!open)}
          style={{ width: 16, textAlign: 'center', color: childBlocks.length ? t.muted : t.faint, fontSize: 10 }}
        >
          {childBlocks.length ? (open ? '▼' : '▶') : '•'}
        </Text>
        <Text style={{ fontSize: 14 }}>{depth === 0 ? '🏠' : '📄'}</Text>
        <PageTitle pageId={pageId} />
      </Row>
      {open && childBlocks.map((b) => <TreeChild key={b} blockId={b} depth={depth + 1} close={close} />)}
    </View>
  );
}

function TreeChild({ blockId, depth, close }: { blockId: string; depth: number; close: () => void }) {
  const child = useCell('blocks', blockId, 'childPageId') as string | undefined;
  if (!child) return null;
  return <TreeNode pageId={child} depth={depth} close={close} />;
}

function SpaceSwitcher({ close }: { close: () => void }) {
  const t = useTheme();
  const { currentSpaceId, setCurrentSpaceId, isWide } = useShell();
  useTable('spaces'); // re-render on space changes
  const [open, setOpen] = useState(false);
  const path = usePathname();
  // Going somewhere else closes the menu.
  const [menuPath, setMenuPath] = useState(path);
  if (path !== menuPath) {
    setMenuPath(path);
    setOpen(false);
  }
  const spaces = liveSpaceIds();
  return (
    <View>
      <Row onPress={() => setOpen(!open)} style={{ paddingVertical: 8 }}>
        <SpaceBadge spaceId={currentSpaceId} />
        <PageTitle pageId={rootPageOf(currentSpaceId)} style={{ fontWeight: '600' }} />
        <Text style={{ color: t.muted, fontSize: 11 }}>{open ? '▲' : '▼'}</Text>
      </Row>
      {open && (
        <View style={{ marginLeft: 8, marginBottom: 6, borderLeftWidth: 1, borderLeftColor: t.border, paddingLeft: 4 }}>
          {spaces.map((sid) => (
            // The active space's highlight wraps its row and the colour swatches under it as one group.
            <View key={sid} style={sid === currentSpaceId ? { backgroundColor: t.active, borderRadius: 6 } : undefined}>
              <Row
                active={sid === currentSpaceId}
                // The delete button sets the height; keep the row no taller than it.
                style={spaces.length > 1 ? { paddingVertical: 0, paddingRight: 0 } : undefined}
                onPress={() => {
                  setCurrentSpaceId(sid);
                  setOpen(false);
                  go(`/page/${rootPageOf(sid)}`, close);
                }}
              >
                <SpaceBadge spaceId={sid} size={16} />
                <PageTitle pageId={rootPageOf(sid)} />
                {spaces.length > 1 && (
                  <IconButton
                    icon={<TrashIcon size={16} color={t.muted} />}
                    // Touch needs a full 44pt target; with a mouse 32px is plenty and keeps the row compact.
                    target={isWide ? 32 : 44}
                    title="Move space to trash"
                    onPress={() => {
                      trashSpace(sid);
                      if (sid === currentSpaceId) {
                        const next = liveSpaceIds()[0];
                        setCurrentSpaceId(next);
                        go(`/page/${rootPageOf(next)}`, close);
                      }
                    }}
                  />
                )}
              </Row>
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
            <Text style={{ color: t.muted, fontSize: 14 }}>＋ New space</Text>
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
function SpaceBadge({ spaceId, size = 22 }: { spaceId: string; size?: number }) {
  const t = useTheme();
  const color = useSpaceColor(spaceId);
  const title = (useCell('pages', rootPageOf(spaceId), 'title') as string | undefined) || '?';
  return (
    <View style={{ width: size, height: size, borderRadius: size / 4.5, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: t.onSpace, fontSize: size * 0.55, fontWeight: '700' }}>{[...title.trim()][0]?.toUpperCase() ?? '?'}</Text>
    </View>
  );
}

/** Swatches to change the current space's color. */
function SpaceColorPicker({ spaceId }: { spaceId: string }) {
  const t = useTheme();
  const current = (useCell('spaces', spaceId, 'color') as SpaceColor | undefined) ?? 'blue';
  const dark = useColorScheme() === 'dark';
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingHorizontal: 10, paddingTop: 4, paddingBottom: 8 }}>
      {SPACE_COLOR_IDS.map((c) => (
        <Pressable
          key={c}
          accessibilityLabel={`${SPACE_COLORS[c].label} space color`}
          onPress={() => setSpaceColor(spaceId, c)}
          hitSlop={4}
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: dark ? SPACE_COLORS[c].dark : SPACE_COLORS[c].light,
            borderWidth: 2,
            borderColor: c === current ? t.text : 'transparent',
          }}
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
  const path = usePathname();
  const { currentSpaceId, setSidebarOpen, isWide, openFeedback } = useShell();
  useRowIds('spaces');
  const rootPageId = String(rootPageOf(currentSpaceId));
  const close = () => !isWide && setSidebarOpen(false);
  return (
    <View style={{ flex: 1, backgroundColor: t.sidebar }} {...webData(chrome)}>
      {/* macOS desktop app: room for the traffic lights, and a handle to drag the window. */}
      {isMacDesktopApp && <View style={{ height: TITLE_BAR_HEIGHT }} {...webData(dragRegion)} />}
      <ScrollView contentContainerStyle={{ padding: 8, paddingBottom: 24 }}>
        <SpaceSwitcher close={close} />

        <View style={{ marginTop: 4 }}>
          <Row active={path === '/todos'} onPress={() => go('/todos', close)}>
            <TodoIcon size={16} color={t.muted} />
            <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>To-dos</Text>
            <OpenTaskCount />
          </Row>
        </View>

        <SectionLabel>Pages</SectionLabel>
        {rootPageId ? <TreeNode key={rootPageId} pageId={rootPageId} depth={0} close={close} /> : null}
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderTopColor: t.border, padding: 8 }}>
        <Row active={path === '/trash'} onPress={() => go('/trash', close)}>
          <TrashIcon size={16} color={t.muted} />
          <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Trash</Text>
        </Row>
        {/* Feedback: the row opens the Feedback screen, ＋ opens the same form as a quick modal. */}
        <Row active={path === '/feedback'} onPress={() => go('/feedback', close)}>
          <FeedbackIcon size={16} color={t.muted} />
          <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Feedback</Text>
          <IconButton
            label="＋"
            size={16}
            title={isWide ? `Send feedback (${comboText(['Mod', 'Shift', 'I'])})` : 'Send feedback'}
            onPress={() => {
              close();
              openFeedback();
            }}
          />
        </Row>
        <Row active={path === '/settings' || path === '/shortcuts'} onPress={() => go('/settings', close)}>
          <SettingsIcon size={16} color={t.muted} />
          <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Settings</Text>
          <BackupDueBadge />
          <SidebarSyncDot />
        </Row>
      </View>
    </View>
  );
}

function BackupDueBadge() {
  const t = useTheme();
  const due = !!useValue('backupDue', 'local');
  return due ? <Text style={{ color: t.warning, fontSize: 12 }}>Backup due</Text> : null;
}

function SidebarSyncDot() {
  const status = String(useValue('status', STATUS) ?? 'off');
  return status === 'off' ? null : <SyncDot status={status} />;
}
