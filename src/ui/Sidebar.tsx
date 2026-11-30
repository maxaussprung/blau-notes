import { router, usePathname } from 'expo-router';
import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useCell, useRowIds, useSliceRowIds, useTable } from 'tinybase/ui-react';
import { createSpace, isPageAlive, liveSpaceIds, trashSpace } from '@/data/model';
import { PAGE_LINKS, indexes, store } from '@/data/store';
import { IconButton, Row, SectionLabel } from './primitives';
import { useShell } from './shell';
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
  const { currentSpaceId, setCurrentSpaceId } = useShell();
  useTable('spaces'); // re-render on space changes
  const [open, setOpen] = useState(false);
  const spaces = liveSpaceIds();
  return (
    <View>
      <Row onPress={() => setOpen(!open)} style={{ paddingVertical: 8 }}>
        <View style={{ width: 22, height: 22, borderRadius: 5, backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center' }}>
          <SpaceInitial pageId={rootPageOf(currentSpaceId)} />
        </View>
        <PageTitle pageId={rootPageOf(currentSpaceId)} style={{ fontWeight: '600' }} />
        <Text style={{ color: t.muted, fontSize: 11 }}>{open ? '▲' : '▼'}</Text>
      </Row>
      {open && (
        <View style={{ marginLeft: 8, marginBottom: 6, borderLeftWidth: 1, borderLeftColor: t.border, paddingLeft: 4 }}>
          {spaces.map((sid) => (
            <Row
              key={sid}
              active={sid === currentSpaceId}
              onPress={() => {
                setCurrentSpaceId(sid);
                setOpen(false);
                go(`/page/${rootPageOf(sid)}`, close);
              }}
            >
              <PageTitle pageId={rootPageOf(sid)} />
              {spaces.length > 1 && (
                <IconButton
                  label="🗑"
                  size={12}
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

function SpaceInitial({ pageId }: { pageId: string }) {
  const title = (useCell('pages', pageId, 'title') as string | undefined) || '?';
  return <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>{[...title.trim()][0]?.toUpperCase() ?? '?'}</Text>;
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

function OpenFeedbackCount() {
  const t = useTheme();
  const fb = useTable('feedback');
  const n = Object.values(fb).filter((f) => f.status === 'open').length;
  if (!n) return null;
  return <Text style={{ color: t.muted, fontSize: 12 }}>{n}</Text>;
}

export function Sidebar() {
  const t = useTheme();
  const path = usePathname();
  const { currentSpaceId, setSidebarOpen, isWide, openCapture } = useShell();
  useRowIds('spaces');
  const rootPageId = String(rootPageOf(currentSpaceId));
  const close = () => !isWide && setSidebarOpen(false);
  return (
    <View style={{ flex: 1, backgroundColor: t.sidebar }}>
      <ScrollView contentContainerStyle={{ padding: 8, paddingBottom: 24 }}>
        <SpaceSwitcher close={close} />

        <View style={{ marginTop: 4 }}>
          <Row active={path === '/todos'} onPress={() => go('/todos', close)}>
            <Text style={{ fontSize: 14 }}>☑️</Text>
            <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>To-dos</Text>
            <OpenTaskCount />
          </Row>
          <Row active={path === '/feedback'} onPress={() => go('/feedback', close)}>
            <Text style={{ fontSize: 14 }}>💬</Text>
            <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Feedback</Text>
            <OpenFeedbackCount />
          </Row>
          <Row active={path === '/trash'} onPress={() => go('/trash', close)}>
            <Text style={{ fontSize: 14 }}>🗑</Text>
            <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Trash</Text>
          </Row>
        </View>

        <SectionLabel>Pages</SectionLabel>
        {rootPageId ? <TreeNode key={rootPageId} pageId={rootPageId} depth={0} close={close} /> : null}
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderTopColor: t.border, padding: 8 }}>
        <Row
          onPress={() => {
            close();
            openCapture();
          }}
        >
          <Text style={{ fontSize: 14 }}>💡</Text>
          <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Capture an idea</Text>
          {isWide && <Text style={{ color: t.faint, fontSize: 12 }}>⌘⇧I</Text>}
        </Row>
      </View>
    </View>
  );
}
