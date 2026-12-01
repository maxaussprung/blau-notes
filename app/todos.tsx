import { router } from 'expo-router';
import { CheckBox } from '@/ui/CheckBox';
import React, { useState } from 'react';
import { Pressable, ScrollView, Text, useColorScheme, View } from 'react-native';
import { useTable } from 'tinybase/ui-react';
import { isPageAlive, liveSpaceIds, pagePath, updateBlock } from '@/data/model';
import { store } from '@/data/store';
import { dueStatus, isDateKey } from '@/lib/dueDate';
import { InlineMarkdown } from '@/lib/markdown';
import { DueDateModal, DueLabel, useToday } from '@/ui/DueDate';
import { Header } from '@/ui/Header';
import { focusLater, spaceKey } from '@/ui/primitives';
import { Toggle } from '@/ui/Toggle';
import { CalendarIcon } from '@/ui/icons';
import { resolveSpaceColor } from '@/ui/spaceColors';
import { useTheme } from '@/ui/theme';

type Item = { id: string; text: string; checked: boolean; pageId: string; due: string; order: number };

/**
 * Open before completed; then by due date (overdue → today → later, as 'YYYY-MM-DD' sorts by date);
 * undated after dated; ties keep their order on the page.
 */
function compareItems(a: Item, b: Item): number {
  if (a.checked !== b.checked) return a.checked ? 1 : -1;
  if (!a.checked && a.due !== b.due) {
    if (!a.due) return 1;
    if (!b.due) return -1;
    return a.due < b.due ? -1 : 1;
  }
  return a.order - b.order;
}

/** Earliest open due date of a list ('' if none) – pages with the most urgent to-do come first. */
const earliest = (items: Item[]) => items.find((i) => !i.checked && i.due)?.due ?? '';

/** All to-dos from every space, grouped by space and page, most urgent first within each space. */
export default function TodosScreen() {
  const t = useTheme();
  const blocks = useTable('blocks');
  const pages = useTable('pages');
  const spaces = useTable('spaces');
  const dark = useColorScheme() === 'dark';
  const [showDone, setShowDone] = useState(false);
  const [dueFor, setDueForState] = useState<string | null>(null);
  // The last to-do whose date was edited (kept after closing: focus returns to its date button).
  const [dueTarget, setDueTarget] = useState('');
  const setDueFor = (id: string | null) => {
    setDueForState(id);
    if (id) setDueTarget(id);
  };
  const today = useToday();

  const bySpace = new Map<string, Map<string, Item[]>>();
  let open = 0;
  let done = 0;
  let overdue = 0;
  for (const [id, b] of Object.entries(blocks)) {
    if (b.type !== 'task' || b.trashedAt) continue;
    const pageId = String(b.pageId);
    if (!isPageAlive(pageId)) continue;
    b.checked ? done++ : open++;
    if (dueStatus(b.due, !!b.checked, today) === 'overdue') overdue++;
    if (b.checked && !showDone) continue;
    const spaceId = String(pages[pageId]?.spaceId ?? '');
    if (!bySpace.has(spaceId)) bySpace.set(spaceId, new Map());
    const byPage = bySpace.get(spaceId)!;
    if (!byPage.has(pageId)) byPage.set(pageId, []);
    byPage.get(pageId)!.push({
      id, text: String(b.text ?? ''), checked: !!b.checked, pageId, due: isDateKey(b.due) ? b.due : '', order: Number(b.order ?? 0),
    });
  }
  for (const byPage of bySpace.values()) for (const list of byPage.values()) list.sort(compareItems);
  /** Pages of a space: the one with the earliest open due date first, undated pages after (in page order). */
  const pagesOf = (spaceId: string) =>
    [...bySpace.get(spaceId)!.entries()].sort(([pa, a], [pb, b]) => {
      const ea = earliest(a);
      const eb = earliest(b);
      if (ea !== eb) return !ea ? 1 : !eb ? -1 : ea < eb ? -1 : 1;
      return 0; // stable: undated pages keep their order
    });

  const spaceOrder = liveSpaceIds();
  const title = (pageId: string) => String(pages[pageId]?.title || 'Untitled');

  // Checking a to-do off by keyboard: focus stays on its row, or moves to the next row when the
  // checked one disappears ("Show completed" off).
  const box = (id: string) => (typeof document === 'undefined' ? null : document.getElementById(`todo-check-${id}`));
  const toggle = (it: Item) => {
    const order = spaceOrder
      .filter((s) => bySpace.has(s))
      .flatMap((s) => pagesOf(s).flatMap(([, items]) => items.map((i) => i.id)));
    const i = order.indexOf(it.id);
    const stays = it.checked || showDone;
    const target = stays ? it.id : (order[i + 1] ?? order[i - 1]);
    updateBlock(it.id, { checked: !it.checked });
    const hadFocus = !!box(it.id) && document.activeElement === box(it.id);
    if (hadFocus && target) focusLater(() => box(target));
  };

  return (
    <View style={{ flex: 1 }}>
      <Header
        title="To-dos"
        right={
          <Toggle value={showDone} onValueChange={setShowDone} label={`Show completed (${done})`} labelFirst />
        }
      />
      <ScrollView contentContainerStyle={{ padding: 20, maxWidth: 760, width: '100%', alignSelf: 'center' }}>
        <Text style={{ color: t.text, fontSize: 30, fontWeight: '700' }}>To-dos</Text>
        <Text style={{ color: t.muted, fontSize: 14, marginTop: 4, marginBottom: 16 }}>
          {open} open{overdue ? ` · ${overdue} overdue` : ''} · To-dos from all your pages, the most urgent first. Add one on any page with “/todo” or “() ”.
        </Text>
        {bySpace.size === 0 && (
          <Text style={{ color: t.muted, fontSize: 15, marginTop: 24 }}>Nothing to do{done && !showDone ? ' – all done 🎉' : ''}.</Text>
        )}
        {spaceOrder
          .filter((s) => bySpace.has(s))
          .map((spaceId) => {
            const root = String(store.getCell('spaces', spaceId, 'rootPageId'));
            const color = resolveSpaceColor(spaces[spaceId]?.color, dark);
            return (
              <View key={spaceId} style={{ marginBottom: 20 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                  <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} />
                  <Text style={{ color, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.6 }}>
                    {title(root)}
                  </Text>
                </View>
                {pagesOf(spaceId).map(([pageId, items]) => (
                  <View key={pageId} style={{ marginBottom: 10 }}>
                    <Pressable role="button" onPress={() => router.push(`/page/${pageId}` as any)}>
                      <Text style={{ color: t.muted, fontSize: 13, marginBottom: 2 }}>
                        📄 {pagePath(pageId).slice(1).map(title).join(' / ') || title(pageId)}
                      </Text>
                    </Pressable>
                    {items.map((it) => (
                      <View key={it.id} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 5 }}>
                        <Pressable
                          nativeID={`todo-check-${it.id}`}
                          role="checkbox"
                          aria-checked={it.checked}
                          accessibilityLabel={it.text || 'Untitled to-do'}
                          hitSlop={8}
                          {...spaceKey(() => toggle(it))}
                          onPress={() => toggle(it)}
                          style={{ paddingTop: 3, paddingRight: 10 }}
                        >
                          <CheckBox checked={!!it.checked} round color={color} mark={t.onSpace} />
                        </Pressable>
                        <Pressable
                          role="button"
                          aria-label={`Open “${it.text || 'Untitled to-do'}” on its page`}
                          style={{ flex: 1 }}
                          onPress={() => router.push(`/page/${pageId}?block=${it.id}` as any)}
                        >
                          <InlineMarkdown
                            text={it.text || 'Untitled to-do'}
                            theme={t}
                            style={{
                              color: it.checked ? t.muted : t.text,
                              fontSize: 16,
                              lineHeight: 24,
                              textDecorationLine: it.checked ? 'line-through' : 'none',
                            }}
                          />
                        </Pressable>
                        <View style={{ height: 24, justifyContent: 'center', marginLeft: 8, flexShrink: 0 }}>
                          {it.due ? (
                            <DueLabel
                              nativeID={`todo-due-${it.id}`}
                              due={it.due}
                              checked={it.checked}
                              spaceColor={color}
                              onPress={() => setDueFor(it.id)}
                              fontSize={14}
                            />
                          ) : (
                            <Pressable
                              nativeID={`todo-due-${it.id}`}
                              onPress={() => setDueFor(it.id)}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel="Set due date"
                              style={({ hovered, pressed }: any) => ({ padding: 3, borderRadius: 4, backgroundColor: hovered || pressed ? t.hover : 'transparent' })}
                            >
                              <CalendarIcon size={15} color={t.faint} />
                            </Pressable>
                          )}
                        </View>
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            );
          })}
      </ScrollView>
      <DueDateModal
        blockId={dueFor}
        onClose={() => setDueFor(null)}
        fallbackFocus={() => document.getElementById(`todo-due-${dueTarget}`)}
      />
    </View>
  );
}
