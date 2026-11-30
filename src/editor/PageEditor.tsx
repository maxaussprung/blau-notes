import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useCell, useSliceRowIds, useTable } from 'tinybase/ui-react';
import { addBlock, blockGroup, getBlock, isTextType, liveBlockIds, moveGroup, setPageTitle, updateBlock } from '@/data/model';
import { LIVE_BLOCKS, indexes } from '@/data/store';
import { useShell } from '@/ui/shell';
import { useTheme } from '@/ui/theme';
import { BlockMenu } from './BlockMenu';
import { BlockRow } from './BlockRow';
import { FocusRequest, focusReq, indent } from './editor';
import { EditorApi, EditorContext } from './EditorContext';

const MAX_WIDTH = 720;

export function PageEditor({ pageId, focusBlockId, focusTitle }: { pageId: string; focusBlockId?: string; focusTitle?: boolean }) {
  const t = useTheme();
  const { isWide } = useShell();
  const blockIds = useSliceRowIds(LIVE_BLOCKS, pageId, indexes);
  const blocks = useTable('blocks');
  const title = (useCell('pages', pageId, 'title') as string | undefined) ?? '';
  const [focus, setFocusState] = useState<FocusRequest | null>(null);
  const focusRef = useRef<FocusRequest | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const titleRef = useRef<any>(null);
  const insets = useSafeAreaInsets();

  // ---- drag & drop ----
  const [reorderMode, setReorderMode] = useState(false);
  const [dragGroup, setDragGroup] = useState<string[] | null>(null);
  const [dropLineY, setDropLineY] = useState<number | null>(null);
  const layouts = useRef<Record<string, { y: number; h: number }>>({});
  const drag = useRef<{ group: string[]; startY: number; beforeId: string | null | undefined } | null>(null);
  const blockIdsRef = useRef<string[]>([]);

  const setFocus = (f: FocusRequest | null) => {
    focusRef.current = f;
    setFocusState(f);
  };

  useEffect(() => {
    setFocus(focusBlockId ? focusReq(focusBlockId, 'end') : null);
    if (focusTitle) setTimeout(() => titleRef.current?.focus(), 50);
  }, [pageId, focusBlockId, focusTitle]);

  // Numbered list counters: restart after any non-numbered block at the same or a lower indent.
  const numbers = useMemo(() => {
    const out: Record<string, number> = {};
    const counters: number[] = [];
    for (const id of blockIds) {
      const b = blocks[id];
      if (!b) continue;
      const lvl = Number(b.indent ?? 0);
      if (b.type === 'numbered') {
        counters.length = lvl + 1;
        counters[lvl] = (counters[lvl] ?? 0) + 1;
        out[id] = counters[lvl];
      } else {
        counters.length = lvl;
      }
    }
    return out;
  }, [blockIds, blocks]);

  blockIdsRef.current = blockIds;

  const setBodySelectable = (on: boolean) => {
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.body.style.userSelect = on ? '' : 'none';
  };

  const beginDrag = (id: string) => {
    const l = layouts.current[id];
    if (!l) return;
    const group = blockGroup(id);
    drag.current = { group, startY: l.y + l.h / 2, beforeId: undefined };
    setFocus(null);
    setBodySelectable(false);
    setDragGroup(group);
  };

  const moveDrag = (dy: number) => {
    const d = drag.current;
    if (!d) return;
    const y = d.startY + dy;
    const candidates = blockIdsRef.current.filter((id) => !d.group.includes(id) && layouts.current[id]);
    const before = candidates.find((id) => {
      const l = layouts.current[id];
      return l.y + l.h / 2 > y;
    });
    d.beforeId = before ?? null;
    if (before) setDropLineY(layouts.current[before].y - 2);
    else {
      const last = layouts.current[candidates[candidates.length - 1]];
      setDropLineY(last ? last.y + last.h + 1 : null);
    }
  };

  const endDrag = (commit: boolean) => {
    const d = drag.current;
    drag.current = null;
    setBodySelectable(true);
    setDragGroup(null);
    setDropLineY(null);
    if (!commit || !d || d.beforeId === undefined) return;
    // Skip no-op drops (back where it was).
    const ids = blockIdsRef.current;
    const after = ids[ids.indexOf(d.group[d.group.length - 1]) + 1] ?? null;
    if (d.beforeId === after) return;
    moveGroup(d.group, d.beforeId);
  };

  const api: EditorApi = useMemo(
    () => ({
      pageId,
      focus,
      getFocusId: () => focusRef.current?.id,
      setFocus,
      openMenu: (id) => setMenuFor(id),
      isWide,
      reorderMode,
      setReorderMode,
      dragGroup,
      registerLayout: (id, y, h) => {
        layouts.current[id] = { y, h };
      },
      beginDrag,
      moveDrag,
      endDrag,
    }),
    [pageId, focus, isWide, reorderMode, dragGroup],
  );

  const focusFirstOrCreate = () => {
    const first = liveBlockIds(pageId).find((id) => isTextType(getBlock(id)!.type));
    setFocus(focusReq(first ?? addBlock(pageId, null), 0));
  };

  const clickBelow = () => {
    const ids = liveBlockIds(pageId);
    const last = getBlock(ids[ids.length - 1] ?? '');
    if (last && last.type === 'text' && !last.text) setFocus(focusReq(ids[ids.length - 1], 0));
    else setFocus(focusReq(addBlock(pageId, undefined), 0));
  };

  const titleStyle = { color: t.text, fontSize: isWide ? 38 : 30, lineHeight: isWide ? 46 : 38, fontWeight: '700' as const };

  const focusedBlock = focus ? getBlock(focus.id) : undefined;
  const showToolbar = !!focusedBlock && (Platform.OS !== 'web' || !isWide);
  const contentWidth = Math.min(width, MAX_WIDTH) - (isWide ? 0 : 0);

  return (
    <EditorContext.Provider value={api}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={Platform.OS === 'ios' ? insets.top : 0}>
        {reorderMode && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              paddingHorizontal: 16,
              paddingVertical: 10,
              backgroundColor: t.accentSoft,
              borderBottomWidth: 1,
              borderBottomColor: t.border,
            }}
          >
            <Text style={{ color: t.text, fontSize: 14, flex: 1 }}>Drag ⋮⋮ to reorder blocks</Text>
            <Pressable onPress={() => setReorderMode(false)} hitSlop={8}>
              <Text style={{ color: t.accent, fontSize: 15, fontWeight: '600' }}>Done</Text>
            </Pressable>
          </View>
        )}
        <ScrollView
          style={{ flex: 1 }}
          scrollEnabled={!dragGroup}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: isWide ? 72 : 18, paddingTop: isWide ? 40 : 16, paddingBottom: 40, flexGrow: 1 }}
        >
          <View style={{ width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', flexGrow: 1 }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
            <View style={{ marginBottom: 12 }}>
              {/* Hidden mirror sizes the multi-line title on every platform. */}
              <Text style={[titleStyle, { opacity: 0 }]}>{title || 'Untitled'}</Text>
              <TextInput
                ref={titleRef}
                value={title}
                onChangeText={(v) => {
                  if (v.includes('\n')) {
                    setPageTitle(pageId, v.replace(/\n/g, ''));
                    focusFirstOrCreate();
                  } else setPageTitle(pageId, v);
                }}
                submitBehavior={Platform.OS === 'web' ? 'newline' : 'submit'}
                onSubmitEditing={Platform.OS === 'web' ? undefined : focusFirstOrCreate}
                placeholder="Untitled"
                placeholderTextColor={t.faint}
                multiline
                scrollEnabled={false}
                style={[
                  titleStyle,
                  { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, padding: 0, textAlignVertical: 'top' },
                  Platform.OS === 'web' ? ({ outlineStyle: 'none', resize: 'none', overflow: 'hidden' } as any) : null,
                ]}
              />
            </View>
            <View>
              {blockIds.map((id) => (
                <BlockRow key={id} id={id} number={numbers[id] ?? 0} containerWidth={contentWidth} />
              ))}
              {dropLineY !== null && (
                <View
                  pointerEvents="none"
                  style={{ position: 'absolute', left: 0, right: 0, top: dropLineY, height: 3, borderRadius: 2, backgroundColor: t.accent }}
                />
              )}
            </View>
            <Pressable onPress={clickBelow} style={{ flexGrow: 1, minHeight: 160 }} accessibilityLabel="Add a block" />
          </View>
        </ScrollView>
        {showToolbar && focusedBlock && (
          <EditToolbar
            onIndent={() => indent(focus!.id, 1)}
            onOutdent={() => indent(focus!.id, -1)}
            onToggleCheckbox={() => {
              const b = getBlock(focus!.id)!;
              updateBlock(focus!.id, { type: b.type === 'todo' ? 'text' : 'todo' });
            }}
            onToggleTask={() => {
              const b = getBlock(focus!.id)!;
              updateBlock(focus!.id, { type: b.type === 'task' ? 'text' : 'task' });
            }}
            onNewBelow={() => {
              const b = getBlock(focus!.id)!;
              setFocus(focusReq(addBlock(pageId, focus!.id, { indent: b.indent }), 0));
            }}
            onMenu={() => setMenuFor(focus!.id)}
            onDone={() => setFocus(null)}
          />
        )}
      </KeyboardAvoidingView>
      <BlockMenu
        blockId={menuFor}
        onClose={() => setMenuFor(null)}
        onReorder={!isWide ? () => setReorderMode(true) : undefined}
      />
    </EditorContext.Provider>
  );
}

function EditToolbar(p: {
  onIndent: () => void;
  onOutdent: () => void;
  onToggleCheckbox: () => void;
  onToggleTask: () => void;
  onNewBelow: () => void;
  onMenu: () => void;
  onDone: () => void;
}) {
  const t = useTheme();
  const B = ({ label, onPress, a11y }: { label: string; onPress: () => void; a11y: string }) => (
    <Pressable accessibilityLabel={a11y} onPress={onPress} style={{ paddingHorizontal: 12, paddingVertical: 10 }}>
      <Text style={{ color: t.text, fontSize: 17 }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: t.border, backgroundColor: t.sidebar }}>
      <ScrollView horizontal keyboardShouldPersistTaps="always" contentContainerStyle={{ alignItems: 'center' }}>
        <B label="⇤" a11y="Outdent" onPress={p.onOutdent} />
        <B label="⇥" a11y="Indent" onPress={p.onIndent} />
        <B label="☐" a11y="Toggle checkbox" onPress={p.onToggleCheckbox} />
        <B label="◎" a11y="Toggle space checkbox" onPress={p.onToggleTask} />
        <B label="↵" a11y="New block below" onPress={p.onNewBelow} />
        <B label="⋯" a11y="Block menu" onPress={p.onMenu} />
      </ScrollView>
      <Pressable onPress={p.onDone} style={{ paddingHorizontal: 14, paddingVertical: 10 }}>
        <Text style={{ color: t.accent, fontSize: 15, fontWeight: '600' }}>Done</Text>
      </Pressable>
    </View>
  );
}
