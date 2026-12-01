import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { allPages, expandSelection, getBlock, moveBlocksToPage, trashBlocks, turnIntoPage } from '@/data/model';
import { Button } from '@/ui/primitives';
import { useTheme } from '@/ui/theme';
import { useFocusOnOpen } from './focus';

/** Bar shown while blocks are selected: Move to… (incl. a new page) · Delete · Cancel. */
export function SelectionBar({
  pageId,
  selected,
  floating,
  onDone,
  moveRequest = 0,
  onRefocus,
}: {
  pageId: string;
  selected: string[];
  floating: boolean;
  onDone: (message?: string) => void;
  /** Bumped to open "Move to…" (the block menu's item for a keyboard selection). */
  moveRequest?: number;
  /** "Move to…" closed without moving: focus back to the selection. */
  onRefocus?: () => void;
}) {
  const t = useTheme();
  const [naming, setNaming] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [byKeyboard, setByKeyboard] = useState(false);
  const count = selected.length;
  const seenMove = useRef(moveRequest);
  useEffect(() => {
    if (moveRequest !== seenMove.current) {
      setByKeyboard(true);
      setPicking(true);
    }
    seenMove.current = moveRequest;
  }, [moveRequest]);

  const defaultTitle = () => {
    const first = getBlock(expandSelection(selected)[0] ?? '');
    return (first?.text ?? '').split('\n')[0].replace(/[#*_`>~]/g, '').trim().slice(0, 60);
  };

  const create = () => {
    turnIntoPage(selected, naming ?? '');
    onDone(`Moved ${expandSelection(selected).length} blocks into a new page.`);
  };

  return (
    <>
      <View
        style={[
          {
            flexDirection: 'row',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
            backgroundColor: t.card,
            borderColor: t.border,
          },
          floating
            ? {
                position: 'absolute',
                bottom: 20,
                alignSelf: 'center',
                borderWidth: 1,
                borderRadius: 10,
                shadowColor: '#000',
                shadowOpacity: 0.18,
                shadowRadius: 12,
                elevation: 6,
                maxWidth: 720,
              }
            : { borderTopWidth: 1 },
        ]}
      >
        {naming === null ? (
          <>
            <Text style={{ color: t.text, fontSize: 14, fontWeight: '600', marginRight: 4 }}>
              {count ? `${count} selected` : 'Tap blocks to select'}
            </Text>
            {count > 0 && <Button label="↗ Move to…" onPress={() => { setByKeyboard(false); setPicking(true); }} />}
            {count > 0 && <Button label="🗑 Delete" kind="danger" onPress={() => { trashBlocks(selected); onDone(`Moved ${count} blocks to the Trash.`); }} />}
            <Button label={count ? 'Cancel' : 'Done'} onPress={() => onDone()} />
          </>
        ) : (
          <>
            <Text style={{ color: t.text, fontSize: 14 }}>New page:</Text>
            <TextInput
              autoFocus
              value={naming}
              onChangeText={setNaming}
              onSubmitEditing={create}
              placeholder="Untitled"
              placeholderTextColor={t.faint}
              style={[
                { minWidth: 180, flexGrow: 1, color: t.text, fontSize: 14, borderWidth: 1, borderColor: t.border, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 6 },
                Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
              ]}
            />
            <Button label="Create page" kind="primary" onPress={create} />
            <Button label="Back" onPress={() => setNaming(null)} />
          </>
        )}
      </View>
      <MovePicker
        visible={picking}
        instant={byKeyboard}
        currentPageId={pageId}
        onClose={() => {
          setPicking(false);
          if (onRefocus) setTimeout(onRefocus, 0);
        }}
        onNewPage={() => {
          setPicking(false);
          setNaming(defaultTitle());
        }}
        onPick={(target, label) => {
          const ok = moveBlocksToPage(selected, target);
          setPicking(false);
          onDone(ok ? `Moved ${count} blocks to “${label}”.` : 'A page can’t be moved into itself or one of its sub-pages.');
        }}
      />
    </>
  );
}

/** Searchable list of every page (with its path) to move blocks into. */
function MovePicker({
  visible,
  currentPageId,
  onClose,
  onPick,
  onNewPage,
  instant,
}: {
  visible: boolean;
  /** No fade (opened from the keyboard; see BlockMenu). */
  instant?: boolean;
  currentPageId: string;
  onClose: () => void;
  onPick: (pageId: string, label: string) => void;
  onNewPage: () => void;
}) {
  const t = useTheme();
  const [q, setQ] = useState('');
  const inputRef = useRef<any>(null);
  useFocusOnOpen(visible, () => inputRef.current);
  const pages = useMemo(() => (visible ? allPages() : []), [visible]);
  const shown = pages.filter((p) => p.id !== currentPageId && p.path.join(' / ').toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <Modal visible={visible} transparent animationType={instant ? 'none' : 'fade'} onRequestClose={onClose}>
      <Pressable onPress={onClose} tabIndex={-1} style={{ flex: 1, backgroundColor: t.overlay, justifyContent: 'center', padding: 16 }}>
        <Pressable
          onPress={() => {}}
          tabIndex={-1}
          accessibilityRole="dialog"
          accessibilityLabel="Move to page"
          style={{ backgroundColor: t.card, borderRadius: 12, width: '100%', maxWidth: 460, maxHeight: '80%', alignSelf: 'center', overflow: 'hidden' }}
        >
          <View style={{ padding: 12, borderBottomWidth: 1, borderBottomColor: t.border }}>
            <TextInput
              ref={inputRef}
              autoFocus
              value={q}
              onChangeText={setQ}
              onKeyPress={(e: any) => {
                if (e.nativeEvent.key !== 'Escape') return;
                e.preventDefault?.();
                onClose();
              }}
              placeholder="Move to page…"
              placeholderTextColor={t.faint}
              style={[{ color: t.text, fontSize: 15, paddingVertical: 4 }, Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null]}
            />
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Pressable onPress={onNewPage} style={({ pressed }) => ({ padding: 12, backgroundColor: pressed ? t.hover : 'transparent' })}>
              <Text style={{ color: t.accent, fontSize: 15 }}>＋ New sub-page here</Text>
            </Pressable>
            {shown.map((p) => (
              <Pressable
                key={p.id}
                onPress={() => onPick(p.id, p.path[p.path.length - 1])}
                style={({ pressed }) => ({ paddingHorizontal: 12, paddingVertical: 9, backgroundColor: pressed ? t.hover : 'transparent' })}
              >
                <Text style={{ color: t.text, fontSize: 15 }} numberOfLines={1}>
                  📄 {p.path[p.path.length - 1]}
                </Text>
                {p.path.length > 1 && (
                  <Text style={{ color: t.muted, fontSize: 12 }} numberOfLines={1}>
                    {p.path.slice(0, -1).join(' / ')}
                  </Text>
                )}
              </Pressable>
            ))}
            {!shown.length && <Text style={{ color: t.muted, padding: 12 }}>No matching pages.</Text>}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
